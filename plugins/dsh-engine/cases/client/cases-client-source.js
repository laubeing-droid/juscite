/* Plugin-owned case application; uses the existing shell bridge and page slot. */
  import { IntakeBoard } from './intake-board.js'
  import {EvidenceWorkbenchPanel} from './evidence-records.js'
  // P07-W07（A0200/A0232/A0241/A0242/A0243/A0249/A0593/A0594/A0954）：案件 AI 分析面板
  import {CaseAiAnalysisPanels, AnalysisPanel, BriefingCard, SuggestionPanel} from './case-ai-panel.js'
  import {MaterialVolume} from './material-volume.js'
  import {EvidencePanel} from './evidence-panel.js'
  import {WorkProducts} from './work-products.js'
  import {MaterialPages} from './material-pages.js'
  import {PartyCertificates} from './party-certificates.js'
  import { InterviewsPanel } from './questionnaire-panel.js'
  import { InterviewRunner } from './interview-runner.js'
  import { createBriefTools } from './brief-tools.js'
  import { ProvisionalStream } from '../../workspace/client/research-client.js'
  import { assistantActionsFor, buildAssistantActionInput, buildAssistantActionPrompt, assistantPreviewOf, canApplyAssistantPreview } from './ai-actions.js'
  import { ReasoningStatusBadge } from './reasoning-panel-ui.tsx'
  // P13-W21（K0475/G026）：案件页快捷搜索面板与意图建议条（手工 h() 组件，无 Next router）。
  import { QuickSearchPanel, IntentSuggestBar } from './intent-search.js'
  import { VizLazyPage } from './viz-lazy-page.js'
  const React = require('react')
  const h = React.createElement
  const { BriefCorrection, OpinionButton } = createBriefTools(React)
  const { useState, useEffect, useRef } = React
  // P07-W01：笔记空间独立入口（UpstreamDoc NotesPage/NoteRichEditor/useNoteRichAutosave 移植；
  // export default 笔记根组件，同一次 client 构建，不新增 loader）
  const NotesRoot = require('./notes/notes-entry.js').default
  const API = '/v1/dsh/plugin-api/api/juscite-cases'
  const color = { text: 'var(--ds-text)', muted: 'var(--ds-text-muted)', border: 'var(--ds-border)', card: 'var(--ds-panel)', background: 'var(--ds-background)', danger: 'var(--ds-danger)' }
  const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
  const primaryControl = { ...control, background: 'var(--ds-accent)', color: 'var(--ds-accent-foreground)', borderColor: 'var(--ds-accent)' }
  const leadCell = { padding: '12px 8px', textAlign: 'left', borderBottom: '1px solid var(--ds-border)', verticalAlign: 'top' }
  const button = (label, onClick, disabled = false, more = {}) => h('button', { type: 'button', onClick, disabled, style: { ...control, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .55 : 1 }, ...more }, label)
  function AnalysisTools({refresh}) {
    const [health,setHealth]=useState(null),[folder,setFolder]=useState(''),[plan,setPlan]=useState(null)
    const [preview,setPreview]=useState(null),[model,setModel]=useState(''),[result,setResult]=useState(null)
    const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState('')
    async function action(task,fn){
      setBusy(task);setError('');setMessage('')
      try{await fn()}catch(e){setError(e.message)}finally{setBusy('')}
    }
    const analyze='/analysis/reaggregate'
    return h('details',{style:{margin:'12px 0'}},
      h('summary',null,'案件工具 · 目录导入、数据体检与画像重聚合'),
      h('p',null,'先查看清单再确认。每批最多 100 件，单件 ≤ 20 MiB；导入根目录和下一级的 PDF、DOC、DOCX、XLS、XLSX、TXT。隐藏（点开头）、案内保留目录、第三层及以下文件只列名，目录链接不跟随。'),
      h('input',{style:control,placeholder:'本机材料目录',value:folder,disabled:!!busy,onChange:e=>{setFolder(e.target.value);setPlan(null);setMessage('');setError('')}}),
      button('预览导入',()=>action('plan',async()=>{
        setPlan(null)
        setPlan(await api('/import/plan',{folderPath:folder.trim()}))
      }),!!busy||!folder.trim()),
      plan&&h('div',{'data-folder-batch':true},
        h('strong',null,plan.folderPath,plan.caseId?' · '+plan.caseId:' · 新案'),
        h('p',null,'清单 '+plan.total+' 项 · '+(plan.planToken?'本批拟导入 '+plan.count:'本批实际导入 '+plan.imported)+' · 跳过 '+plan.skipped.length+' · 失败 '+plan.failed.length+' · 待续批 '+plan.remaining),
        plan.unknown>0&&h('p',{role:'alert'},'存在不可枚举目录或路径，各计一项，内容数量未知。请核权后重扫。'),
        h('div',{style:{maxHeight:260,overflow:'auto'}},h('table',{'aria-label':'目录逐项结果'},
          h('thead',null,h('tr',null,['来源','状态','去向或原因'].map(t=>h('th',{key:t},t)))),
          h('tbody',null,plan.items.map(row=>h('tr',{key:row.path},
            h('td',null,row.path),
            h('td',null,row.status==='accepted'?(plan.planToken?'拟入案':'已入案'):row.status==='failed'?'失败':'跳过'),
            h('td',null,({hidden:'隐藏项',depth:'第三层及以下',reserved:'保留目录',link:'链接或重解析点',unsupported:'非支持文档',batch_limit:'超出单批 100 件，待续批',
              oversize:'超过 20 MiB',unreadable:'无法读取',unlisted:'无法列目录',copy_failed:'写入失败，待重试',already_imported:'已入案，不重复',target_changed:'案内副本已变更或缺失，请核对'})[row.reason],
              row.error&&' · '+row.error,row.updated&&' · 来源已改版，另存新副本',row.name&&' → evidence/'+row.name)))))),
        plan.warnings.map((note,i)=>h('p',{key:i},note)),
        plan.planToken?button(plan.caseId?'确认续入本案':'确认导入并建案',()=>action('import',async()=>{
          const value=await api('/import/commit',{folderPath:plan.folderPath,planToken:plan.planToken,previousToken:plan.previousToken,caseId:plan.caseId})
          setMessage((value.alreadyCommitted?'已导入，未重复建案':'本批已登记')+' · '+value.caseId)
          setPlan(value)
          await refresh()
        }),!!busy||!plan.count):button(plan.remaining?'继续下一批':plan.failed.length?'重试失败项':'重扫文件变更',()=>action('continue',async()=>{
          setPlan(await api('/import/plan',{folderPath:plan.folderPath,caseId:plan.caseId,previousToken:plan.previousToken}))
        }),!!busy)),
      h('hr'),button('数据体检',()=>action('read',async()=>{setHealth(null);setHealth(await api('/analysis/db-health'))}),!!busy),
      health&&h('div',null,h('p',null,health.scope),h('ul',null,Object.entries(health.tables).map(([name,n])=>h('li',{key:name},name+' · '+(n??'未建表'))))),
      button('全案重聚合',()=>action('preview',async()=>{
        setResult(null);setPreview(null)
        const value=await api(analyze,{})
        if(!value.available)throw Error(value.reason)
        setPreview(value)
      }),!!busy),
      preview&&h('div',null,
        h('p',null,preview.cases+' 件可访问在办案。将对其中 '+preview.willCallModel+' 件调用模型，可能发送案件材料至服务商并产生费用。'),
        h('input',{style:control,placeholder:'确认使用的模型 ID',disabled:!!busy,value:model,onChange:e=>setModel(e.target.value)}),
        button('确认调用模型',()=>action('batch',async()=>{
          const value=await api(analyze,{caseIds:preview.caseIds,confirm:true,model:model.trim()})
          if(!value.available)throw Error(value.reason)
          setResult(value);setPreview(null)
        }),!!busy||!model.trim()||!preview.cases),
        busy==='batch'&&button('停止重聚合',async()=>{
          try{await api(analyze,{cancel:true});setMessage('停止请求已发送，等待结果')}catch(e){setError(e.message)}
        })),
      result&&h('div',null,h('p',null,(result.cancelled?'已停止':'已结束')+' · '+result.results.length+'/'+result.total+' 件，完成 '+result.done+' 件，失败 '+result.failed+' 件'),
        h('ul',null,result.results.map(row=>h('li',{key:row.id},row.caseId+' · '+({done:'完成',failed:'失败',aborted:'取消',draft:'草稿'}[row.status])+
          (row.error?' · '+row.error:'')+' · 费用 '+(row.cost==null?'未知':JSON.stringify(row.cost)))))),
      message&&h('p',{role:'status'},message),error&&h('p',{role:'alert'},error))
  }
  async function api(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) {
      const error = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成')
      error.status=response.status;error.payload = result; throw error
    }
    return result
  }
  function downloadContractFile(file) {
    const bytes=file.base64?Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0)):file.text
    const url=URL.createObjectURL(new Blob([bytes],{type:file.contentType}))
    const link=document.createElement('a')
    link.href=url;link.download=file.filename;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  function ContractTablesPanel() {
    const labels={terms:'关键条款',obligations:'义务台账',cp:'CP 清单'}
    const tags={legal:'法律',commercial:'商业',operational:'运营'}
    const [deals,setDeals]=useState([]),[deal,setDeal]=useState(null),[contract,setContract]=useState(null)
    const [tables,setTables]=useState({}),[edits,setEdits]=useState({}),[materials,setMaterials]=useState([])
    const [sources,setSources]=useState([]),[materialId,setMaterialId]=useState(''),[version,setVersion]=useState('')
    const [zone,setZone]=useState('Asia/Shanghai'),[executed,setExecuted]=useState(false)
    const [tag,setTag]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[source,setSource]=useState(null)
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{run(async()=>setDeals((await api('/deals')).deals.filter(item=>item.case_id)))},[])
    const chooseDeal=id=>run(async()=>{
      if(Object.keys(edits).length&&!window.confirm('切换交易将丢弃尚未保存的子表编辑。继续？'))return
      setDeal(id?await api('/deals/item?id='+encodeURIComponent(id)):null);setContract(null);setTables({});setEdits({});setSource(null)
    })
    const chooseContract=id=>run(async()=>{
      if(Object.keys(edits).length&&!window.confirm('切换合同将丢弃尚未保存的子表编辑。继续？'))return
      if(!id){setContract(null);setTables({});setEdits({});return}
      const result=await api('/contracts?contractId='+encodeURIComponent(id))
      const path='/v1/dsh/plugin-api/api/juscite-docs/documents?caseId='+encodeURIComponent(result.contract.caseId)
      const request=window.jusciteRuntimeRequest||window.dsGui.runtimeRequest
      const response=await request(path,'GET')
      const docs=JSON.parse(response.body||'{}')
      if(!response.ok)throw new Error(docs.error||'同案材料不可用')
      setContract(result.contract);setTables(result.tables);setEdits({});setMaterials(docs.documents)
      setSources(result.tables.obligations.sources||result.tables.terms.sources||result.tables.cp.sources||[])
      setExecuted(result.tables.obligations.executed);setZone(result.tables.obligations.zone)
      setMaterialId('');setVersion('');setSource(null)
    })
    const selectSource=id=>{setMaterialId(id);setVersion(String(materials.find(item=>item.id===id)?.revision||''))}
    const addSource=()=>{
      const revision=Number(version)
      if(!materialId||!Number.isSafeInteger(revision)||revision<1)return
      if(!sources.some(ref=>ref.materialId===materialId&&ref.revision===revision))setSources([...sources,{materialId,revision}])
    }
    const generate=kind=>run(async()=>{
      const result=await api('/contracts/generate',{contractId:contract.id,kind,sources,zone,expectedRevision:tables[kind].revision})
      setEdits(current=>({...current,[kind]:{rows:result.rows,sources,zone,executed}}))
      setNotice(labels[kind]+'已生成草稿，请核对并保存。')
    })
    const editCell=(kind,index,column,value)=>{
      const current=edits[kind]||{rows:tables[kind].rows,sources:tables[kind].sources,zone,executed}
      const rows=current.rows.map((row,rowIndex)=>rowIndex===index?{...row,cells:row.cells.map((cell,cellIndex)=>cellIndex===column?value:cell)}:row)
      setEdits({...edits,[kind]:{...current,rows}})
    }
    const save=(kind,confirm=false)=>run(async()=>{
      if(confirm&&!window.confirm('确认已人工核对该子表及其原文版本？'))return
      const existing=tables[kind], pending=edits[kind]
      const input={contractId:contract.id,expectedRevision:existing.revision,confirm}
      if(!confirm)Object.assign(input,{rows:pending?.rows||existing.rows,sources:pending?.sources||existing.sources,
        zone,executed})
      const result=await api('/contracts/'+kind+'/save',input)
      setTables(current=>({...current,[kind]:result.table}))
      setEdits(current=>{const next={...current};delete next[kind];return next})
      setNotice(labels[kind]+(confirm?'已确认。':'草稿已保存。'))
    })
    const download=kind=>run(async()=>{
      const result=await api('/contracts/export',{contractId:contract.id,kind,expectedRevision:tables[kind].revision})
      downloadContractFile(result.export)
    })
    const preview=(kind,ref)=>run(async()=>{
      if(edits[kind]){setSource({title:ref.title,revision:ref.revision,quote:ref.quote});return}
      const query=new URLSearchParams({contractId:contract.id,kind,materialId:ref.materialId,revision:ref.revision,offset:ref.offset})
      const result=await api('/contracts/tables/item?'+query)
      setSource({title:result.source.title,revision:result.source.revision,quote:result.ref.quote,content:result.source.content})
    })
    const task=index=>run(async()=>{
      if(!window.confirm('把此已确认义务派为本案待办？'))return
      const result=await api('/contracts/obligations/task',{contractId:contract.id,expectedRevision:tables.obligations.revision,index,confirmCreateTask:true})
      setNotice('已建立待办：'+result.task.title)
    })
    const choice=(label,value,change,entries)=>h('label',null,label,' ',h('select',{value,disabled:busy,style:control,onChange:e=>change(e.target.value)},
      h('option',{value:''},'请选择'),entries.map(([key,name])=>h('option',{key,value:key},name))))
    const renderRows=(kind,rows)=>h('table',{style:{borderCollapse:'collapse',width:'100%'},'aria-label':labels[kind]},
      h('thead',null,h('tr',null,tables[kind].columns.map(label=>h('th',{key:label,style:leadCell},label)))),
      h('tbody',null,rows.map(({row,index})=>h('tr',{key:index},row.cells.map((cell,column)=>{
        const location=(kind==='terms'&&column===2)||(kind==='obligations'&&column===7)||(kind==='cp'&&column===1)
        const readOnly=location||kind==='cp'&&[0,3].includes(column)||kind==='obligations'&&[0,1,10].includes(column)
        return h('td',{key:column,style:leadCell},location?
          row.refs.map((ref,i)=>button(ref.title+' r'+ref.revision+' '+ref.clause,()=>preview(kind,ref),busy,{key:i})):
          readOnly?cell:h('textarea',{rows:2,'aria-label':tables[kind].columns[column]+' '+(index+1),value:cell,disabled:busy,
            onChange:e=>editCell(kind,index,column,e.target.value)}),
          kind==='terms'&&column===0&&h('div',null,tags[row.tag]),
          kind==='terms'&&column===1&&h('small',null,row.materialMissing?'重大缺项，待核':row.inference?'推断，待核':'材料记载值'),
          kind==='obligations'&&column===2&&tables[kind].status==='confirmed'&&!edits[kind]&&button('人工转待办',()=>task(index),busy))
      })))))
    const renderTable=kind=>{
      const table=tables[kind],local=edits[kind]
      const rows=(local?.rows||table.rows).map((row,index)=>({row,index})).filter(item=>kind!=='terms'||!tag||item.row.tag===tag)
      const categories=kind==='cp'?Map.groupBy(rows,item=>item.row.category):null
      return h('section',{key:kind,style:{marginTop:24},'data-contract-subtable':kind},h('h3',null,labels[kind]),
        h('p',null,local?'未保存草稿':table.status==='confirmed'?'已人工确认':'Draft'),
        kind==='terms'&&choice('筛选条款',tag,setTag,Object.entries(tags)),
        kind==='obligations'&&!executed&&h('p',{role:'note'},'Draft — not confirmed as executed'),
        h('div',{className:'nonlit-actions'},button('用方法生成',()=>generate(kind),busy||!sources.length),
          button('存入本合同',()=>save(kind),busy||(!local&&!table.revision)),
          button('确认',()=>save(kind,true),busy||!!local||!table.revision||table.status==='confirmed'),
          button('导出',()=>download(kind),busy||!!local||!table.revision)),
        rows.length?h('div',{style:{overflowX:'auto'}},categories?[...categories].map(([category,items])=>h('div',{key:category},h('h4',null,category),renderRows(kind,items))):renderRows(kind,rows)):
          h('p',null,kind==='terms'&&tag?'此类无已提取条款，待核材料。':'暂无子表记录。'),
        kind==='obligations'&&table.keyDates.length>0&&h('div',null,h('h4',null,'Key Dates · '+table.zone),
          h('ul',null,table.keyDates.map((item,i)=>h('li',{key:i},item.highlight?h('mark',null,item.date+' · 90 日内'):item.date,
            ' · '+item.kind+' · '+table.rows[item.index].cells[2]+(item.past?' · 已过':'')+(item.basis?' · '+item.basis:'')))))
      )
    }
    return h('div',{style:{padding:20},'data-contract-tables':true},
      h('h2',null,'合同子表'),error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
      choice('交易',deal?.deal.id||'',chooseDeal,deals.map(item=>[item.id,item.title])),
      deal&&choice('合同',contract?.id||'',chooseContract,deal.contracts.map(item=>[item.id,item.name])),
      contract&&h(React.Fragment,null,h('div',{style:{marginTop:16}},
        choice('同案材料',materialId,selectSource,materials.map(item=>[item.id,item.title])),
        h('label',null,'版本 ',h('input',{type:'number',min:1,value:version,onChange:e=>setVersion(e.target.value)})),
        button('加入本次材料',addSource,busy||!materialId||!version),
        h('ul',null,sources.map(ref=>h('li',{key:ref.materialId+':'+ref.revision},
          (materials.find(item=>item.id===ref.materialId)?.title||ref.materialId)+' r'+ref.revision,
          button('移除',()=>setSources(sources.filter(item=>item!==ref)),busy)))),
        h('label',null,'业务时区 ',h('input',{value:zone,onChange:e=>setZone(e.target.value)})),
        h('label',null,h('input',{type:'checkbox',checked:executed,onChange:e=>setExecuted(e.target.checked)}),'我已核实合同完成签署')),
        ...Object.keys(labels).map(renderTable)),
      source&&h('aside',{'aria-label':'原文定位'},h('h3',null,source.title+' r'+source.revision),
        button('关闭原文',()=>setSource(null)),h('blockquote',null,source.quote),
        source.content&&h('details',null,h('summary',null,'查看完整版本'),h('pre',{style:{whiteSpace:'pre-wrap'}},source.content))))
  }

  const money = (cents) => { const value = BigInt(cents || 0), abs = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}` }
  const centsTextOf = (value, label = '金额') => {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error(`${label}请填写非负金额，最多两位小数`)
    const [whole, fraction = ''] = value.split('.')
    return String(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
  }
  const centsOf = (value) => {
    const cents = Number(centsTextOf(value, '标的额'))
    if (!Number.isSafeInteger(cents)) throw new Error('金额超出当前表单精确范围')
    return cents
  }
  const statusNames = { draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }
  /* P13-W17 K0172：当事人角色七值中文标签（与 registry.js 导出的 ROLE_LABEL 同序；客户端
     独立常量，不新增跨端 import）。 */
  const PARTY_ROLES = [['CLIENT', '委托方'], ['OPPOSING_PARTY', '对方'], ['THIRD_PARTY', '第三人'], ['CO_LITIGANT', '共同诉讼人'], ['AGENT', '代理人'], ['WITNESS', '证人'], ['OTHER', '其他当事人']]
  const fresh = () => ({ title: '', party: '', caseNo: '', owner: '', case_type: 'civil_first', cause: '', court: '', procedure_code: '', our_role: '', opponent: '', amount: '', agency_fee: '', opened_on: new Date().toLocaleDateString('sv-SE'), closed_on: '', case_status: 'draft', conflictReviewed: false, conflictReason: '', firstNote: '' })

  /* P01-W03 材料作业控制条（A0810/U0364）：只读消费 workspace 材料作业公开状态。
     选件/明确本机目录、开始、暂停取消、单件重识别、重试失败、刷新、重链；逐件显示
     阶段/页缺口/错误详情；同 caseId+jobId 轮询 /materials/job，跨案切换作废旧轮询。
     路径选择用现 window.dsGui.getLocalFilePath 桥，不新增 IPC。 */
  const WAPI = '/v1/dsh/plugin-api/api/juscite-workspace'
  const itemStatusNames = { queued: '排队', parsing: '解析中', recognizing: '识别中', done: '完成', partial: '部分完成', rejected: '拒绝', failed: '失败', cancelled: '已取消', interrupted: '已中断' }
  const ocrState = { queued: '排队中', running: '识别中', stopped: '已停止', completed: '完成', partial: '部分完成', failed: '失败' }
  const engineNames = { local: '本机 Tesseract', 'pp-ocrv6': '本机 PP-OCRv6', 'user-endpoint': '自设服务', vision: '本机视觉模型' }
  const ocrRow = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '8px 0' }
  const ocrText = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 270, overflow: 'auto' }
  const runningOcr = job => ['queued', 'running'].includes(job.status)
  const relativeMaterial = path => path && !/^(?:[\\/])|:|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)
  function ocrPages(value) {
    if (!value.trim()) return undefined
    const pages = new Set()
    for (const item of value.split(/[,，、]/)) {
      const match = item.trim().match(/^([1-9]\d*)(?:\s*-\s*([1-9]\d*))?$/)
      if (!match) throw new Error('页码请用 1,3-5，留空识别全部页。')
      const first = Number(match[1]), last = Number(match[2] || first)
      if (!Number.isSafeInteger(last) || last > 1000000 || last < first || last - first >= 50) throw new Error('请按正序填写页码，每批最多 50 页。')
      for (let page = first; page <= last; page++) pages.add(page)
      if (pages.size > 50) throw new Error('请分批，每批最多 50 页。')
    }
    return [...pages].sort((a, b) => a - b)
  }
  function OcrPage({ job, page, result, retry, disabled, caseId, wcall }) {
    const [image, setImage] = useState(''), [size, setSize] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
    const { text = '', engine, dpi, crop, confidence, bbox = [], removed = [] } = result || {}
    const missing = job.missing.includes(page)
    const preview = async () => {
      if (image) { setImage(''); setSize(null); return }
      setLoading(true); setError('')
      try {
        const data = await wcall('/intake/probe', { caseId, paths: [job.path], previewPage: page, revision: job.revision, dpi: dpi || job.options.dpi })
        if (!data.image) throw new Error('没有可用原图')
        setImage('data:image/png;base64,' + data.image)
      } catch (e) { setError(e.message) } finally { setLoading(false) }
    }
    const download = format => {
      const json = format === 'json'
      const content = json ? JSON.stringify({ page, path: job.path, missing, text, engine, dpi, crop, confidence, bbox, removed, error: result.error }, null, 2) : text
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([content], { type: (json ? 'application/json' : 'text/plain') + ';charset=utf-8' }))
      link.download = job.path.split(/[\\/]/).pop() + '-第' + page + '页.' + format
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    }
    return h('article', { style: { borderTop: '1px solid ' + color.border } },
      h('div', { style: ocrRow },
        h('strong', null, '第 ' + page + ' 页'),
        missing ? '缺页' : result ? engine + ' · ' + dpi + ' dpi' : '尚无结果',
        confidence != null && '置信度 ' + confidence,
        crop && '裁剪 (px) ' + [crop.x, crop.y, crop.width, crop.height].join(', '),
        button(image ? '收起原图' : '原图与识别框', preview, loading),
        missing && retry && button('重试第 ' + page + ' 页', () => retry(page), disabled),
        result && button('下载 JSON', () => download('json')),
        text && button('下载文本', () => download('txt'))),
      (error || result?.error) && h('p', { role: 'alert' }, error || result.error),
      image && h('div', { style: { position: 'relative' } },
        h('img', { src: image, alt: '第 ' + page + ' 页原图', style: { width: '100%', display: 'block' },
          onLoad: e => setSize([e.target.naturalWidth, e.target.naturalHeight]),
          onError: () => { setImage(''); setError('原图加载失败') } }),
        size && h('svg', { viewBox: '0 0 ' + size.join(' '), style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } },
          bbox.map(({ bbox: [x, y, right, bottom], text }, i) =>
            h('rect', { key: i, x, y, width: right - x, height: bottom - y, stroke: '#0072cf', vectorEffect: 'non-scaling-stroke', fill: '#0072cf15' }, h('title', null, text))))),
      text && h('pre', { style: ocrText }, text),
      !!bbox.length && h('details', null, h('summary', null, '原页识别框 · ' + bbox.length),
        h('pre', { style: ocrText }, bbox.map(b => '[' + b.bbox.join(', ') + '] ' + b.text + ' · ' + (b.confidence ?? '—')).join('\n'))),
      !!removed.length && h('details', null, h('summary', null, '已移除的页眉页脚'), h('pre', { style: ocrText }, removed.join('\n'))))
  }

  function CaseOcr({ caseId, wcall, initial }) {
    const [config, setConfig] = useState(null), [endpoint, setEndpoint] = useState('')
    const [paths, setPaths] = useState(''), [chosen, setChosen] = useState(''), [waived, setWaived] = useState([]), [report, setReport] = useState(null)
    const [loaded, setLoaded] = useState(false)
    const [jobs, setJobs] = useState([]), [id, setId] = useState(''), [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState(''), [error, setError] = useState(''), [pollError, setPollError] = useState('')
    const [params, setParams] = useState({ engine: 'default', pages: '', dpi: 300, language: 'chi_sim+eng', psm: 6, priority: 'user-active', removeHeaders: false, crop: false, x: 0, y: 0, width: '', height: '' })
    const token = useRef(null), google = useRef(null), generation = useRef(0)
    const [consent, setConsent] = useState(''), [retryConsent, setRetryConsent] = useState('')
    const names = [...new Set(paths.split(/\r?\n/).map(p => p.trim()).filter(Boolean))]
    const path = names.includes(chosen) ? chosen : names[0]
    const job = jobs.find(j => j.id === id) || jobs[0]
    const suggestions = [...new Set([...(initial?.jobs || []).flatMap(j => (j.items || []).map(i => i.path)), ...jobs.map(j => j.path)].filter(relativeMaterial))]
    const engines = '/materials/ocr/engines'
    const applyConfig = value => { setConfig(value); setEndpoint(value.endpoint || '') }
    const reset = () => { setConsent(''); setRetryConsent('') }
    useEffect(() => {
      let active = true
      wcall(engines).then(data => { if (active) applyConfig(data) }).catch(() => { if (active) setError('无法读取 OCR 引擎配置') })
      return () => { active = false; generation.current++ }
    }, [])
    useEffect(() => {
      if (initial) { setJobs((initial.ocrJobs || []).filter(j => j.caseId === caseId)); setLoaded(true) }
    }, [initial])
    useEffect(() => {
      const pending = jobs.filter(runningOcr)
      if (!pending.length || busy) return
      const seq = generation.current
      const poll = async () => {
        const replies = await Promise.allSettled(pending.map(j => wcall('/materials/job?id=' + encodeURIComponent(j.id) + '&caseId=' + encodeURIComponent(caseId))))
        if (seq !== generation.current) return
        if (replies.some(r => [401, 403].includes(r.reason?.status))) {
          setJobs([]); setReport(null); setLoaded(false); setConfig(null); reset()
          setPollError('当前无权读取 OCR 作业，请重新取得授权后刷新。')
          return
        }
        const updates = new Map(), notes = []
        replies.forEach((reply, i) => {
          const item = reply.value?.job
          if (item?.caseId !== caseId || item.id !== pending[i].id) return
          updates.set(item.id, item)
          if (!runningOcr(item)) notes.push(item.path + ' · ' + ocrState[item.status] + ' · 缺页 ' + item.missing.length)
        })
        setPollError(updates.size === pending.length ? '' : '进度更新失败，正在重试')
        if (notes.length) setNotice(notes.join('；'))
        setJobs(old => old.map(j => updates.get(j.id) || j))
      }
      const timer = setTimeout(poll, 1200)
      return () => { clearTimeout(timer); generation.current++ }
    }, [jobs, busy])
    const run = async (action, secret = false) => {
      generation.current++; setBusy(true); setError(''); setNotice(''); setPollError(''); reset()
      try { await action() } catch (e) { setError(secret ? '引擎配置未保存，请检查权限、服务地址与凭据。' : e.message) }
      finally { setBusy(false) }
    }
    const reload = () => run(async () => {
      applyConfig(await wcall(engines))
      const list = await wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId))
      setJobs((list.ocrJobs || []).filter(j => j.caseId === caseId))
      setLoaded(true)
    })
    const save = change => run(async () => {
      token.current.value = google.current.value = ''
      await wcall(engines, { ...change, version: config.version })
      applyConfig(await wcall(engines))
      setNotice('引擎配置已保存')
    }, true)
    const effective = engine => engine === 'default' ? config?.defaultEngine : engine
    const engine = effective(params.engine), retryEngine = effective(job?.options?.engine)
    const remote = name => ['vision', 'user-endpoint'].includes(name)
    const available = name => config?.engines.find(e => e.id === name)?.available
    const acceptJob = item => {
      if (!item || item.caseId !== caseId) throw new Error('作业与案件不匹配')
      setJobs(old => [item, ...old.filter(j => j.id !== item.id)])
      setId(item.id); setNotice(item.path + ' · ' + ocrState[item.status])
    }
    const start = () => run(async () => {
      const { pages, dpi, crop, x, y, width, height, psm, language, ...rest } = params
      if (!relativeMaterial(path)) throw new Error('请选择案卷内的相对路径')
      if (!Number.isInteger(+dpi) || +dpi < 72 || +dpi > 600) throw new Error('分辨率需为 72 至 600 的整数')
      const ocr = { ...rest, version: config.version, pages: ocrPages(pages), dpi: +dpi, psm: +psm, language: engine === 'pp-ocrv6' ? 'chi_sim+eng' : language,
        allowExternal: remote(engine) && consent === 'external', allowGoogle: !remote(engine) && consent === 'google' }
      if (crop) {
        if (![x, y, width, height].every(n => n !== '' && Number.isSafeInteger(+n) && +n >= 0 && +n <= 40000) || !+width || !+height) throw new Error('裁剪坐标需要非负整数，宽和高必须大于 0，最大 40000。')
        ocr.crop = { x: +x, y: +y, width: +width, height: +height, unit: 'px' }
      }
      acceptJob((await wcall('/materials/jobs', { caseId, paths: [path], ocr })).job)
    })
    const retry = page => run(async () => {
      acceptJob((await wcall('/materials/retry', { caseId, id: job.id, page, version: config.version,
        allowExternal: remote(retryEngine) && retryConsent === 'external', allowGoogle: !remote(retryEngine) && retryConsent === 'google' })).job)
    })
    const probe = () => run(async () => {
      setReport(null)
      if (!names.every(relativeMaterial)) throw new Error('仅支持本案相对路径')
      setReport(await wcall('/intake/probe', { caseId, paths: names, waived }))
    })
    const field = (key, title, options, attrs = {}) => {
      const props = { 'aria-label': title, value: params[key], style: { ...control, maxWidth: '100%' },
        onChange: e => { reset(); setParams({ ...params, [key]: e.target.value }) }, ...attrs }
      return h('label', { key }, title + ' ', options ? h('select', props, options) : h('input', props))
    }
    const option = (value, title = value, disabled = false) => h('option', { key: value, value, disabled }, title)
    const toggle = (title, checked, update, disabled = false) => h('label', null,
      h('input', { type: 'checkbox', checked, disabled, onChange: e => update(e.target.checked) }), ' ' + title)
    const authorize = (name, isRetry) => {
      const external = remote(name), type = external ? 'external' : 'google'
      const destination = name === 'user-endpoint' ? config?.endpoint : name === 'vision' ? '本机视觉模型' : 'Google Vision'
      return toggle((isRetry ? '本次重试' : '本次识别') + (external ? '允许外发至 ' : '允许本机失败后回退至 ') + destination,
        (isRetry ? retryConsent : consent) === type, checked => (isRetry ? setRetryConsent : setConsent)(checked ? type : ''),
        !external && !config?.googleConfigured)
    }
    const choices = config?.engines.map(e => option(e.id, engineNames[e.id] + (e.available ? '' : '（不可用）'), !e.available))
    const changePaths = value => { setPaths(value); setReport(null); setWaived([]); setChosen(''); reset() }
    const canRetry = job && ['partial', 'failed', 'stopped'].includes(job.status)
    const retryDisabled = busy || !available(retryEngine) || (remote(retryEngine) && retryConsent !== 'external')
    const count = value => Array.isArray(value) ? value.length : value ?? '—'
    const number = { type: 'number', min: 0, step: 1, style: { ...control, width: 90 } }
    const password = (key, label, ref, configured) => h('div', { style: ocrRow },
      h('label', null, label + (configured ? '（已配置）' : '（未配置）'),
        h('input', { style: control, ref, type: 'password', autoComplete: 'off', 'aria-label': label })),
      button('保存' + label, () => { if (ref.current.value) save({ [key]: ref.current.value }); else setError('请先填写' + label) }, busy),
      button('删除' + label, () => save({ [key]: '' }), busy || !configured))
    return h('section', { 'data-case-ocr': true, style: { margin: '12px 0', overflowWrap: 'anywhere' } },
      h('div', { role: 'status', 'aria-live': 'polite' }, notice && 'OCR · ' + notice, pollError),
      h('details', null, h('summary', { style: { cursor: 'pointer' } }, '逐页 OCR 与摄入探测'),
        h('fieldset', { disabled: busy, style: { border: 0, minWidth: 0, margin: 0, padding: 0 } },
          h('div', { style: ocrRow },
            h('textarea', { rows: 2, 'aria-label': '案卷相对路径', placeholder: '案卷内相对路径，每行一件，如 证据/扫描件.pdf',
              style: { ...control, flex: '1 1 240px' }, value: paths, onChange: e => changePaths(e.target.value) }),
            !!suggestions.length && h('select', { style: { ...control, maxWidth: '100%' }, 'aria-label': '添加已有材料', value: '',
              onChange: e => changePaths([...new Set([...names, e.target.value])].join('\n')) },
              option('', '添加已有材料', true), suggestions.map(p => option(p)))),
          h('details', null, h('summary', null, '本机摄入探测 · ' + names.length + ' 件'),
            h('p', null, '已豁免的材料不计入已读或未读。'),
            names.map(p => h('div', { key: p }, toggle('豁免 ' + p, waived.includes(p), value => {
              setReport(null); setWaived(value ? [...waived, p] : waived.filter(n => n !== p))
            }))),
            button('摄入探测', probe, busy || !names.length),
            report && h('div', null,
              h('p', null, '已读 ' + count(report.read) + ' · 未读 ' + count(report.unread) + ' · 豁免 ' + count(report.waived)),
              report.cancelled && h('p', { role: 'alert' }, '探测已取消，仅列出已处理的材料。'),
              report.visualPages != null && h('p', null, '待看图核验 ' + report.visualPages + ' 页'),
              report.sources.map(s => h('details', { key: s.sourceId || s.name },
                h('summary', null, s.name + ' · ' + s.readStatus + ' · ' + (s.sourceId || '')),
                s.error && h('p', { role: 'alert' }, s.error),
                s.pages.map(p => h('div', { key: p.page }, '第 ' + p.page + ' 页 · ' + p.status + ' · ' + p.readStatus + (p.dpi ? ' · ' + p.dpi + ' dpi' : ''),
                  p.preview && h('img', { alt: '摄入预览第 ' + p.page + ' 页', loading: 'lazy', style: { display: 'block', maxWidth: '100%' }, src: 'data:image/png;base64,' + p.preview }),
                  p.text && h('pre', { style: ocrText }, p.text))))))),
          config && h('details', { style: { marginTop: 10 } }, h('summary', null, '全局引擎与凭据 · ' + engineNames[config.defaultEngine]),
            h('div', { style: ocrRow }, h('label', null, '全局默认引擎 ',
              h('select', { style: control, 'aria-label': '全局默认引擎', value: config.defaultEngine, onChange: e => save({ defaultEngine: e.target.value }) }, choices)),
              button('恢复本机默认', () => save({ defaultEngine: 'local' }), busy)),
            config.engines.map(e => h('div', { key: e.id }, engineNames[e.id] + ' · ' + (e.available ? '可用' : '不可用') + ' ' + (e.message || ''))),
            h('div', { style: ocrRow },
              h('input', { style: { ...control, flex: '1 1 240px' }, value: endpoint, autoComplete: 'off', placeholder: 'HTTPS 服务地址', 'aria-label': '服务地址',
                onChange: e => { reset(); setEndpoint(e.target.value) } }),
              button('保存地址', () => /[?#@]/.test(endpoint) ? setError('服务地址不能包含凭据、参数或片段') : save({ endpoint: endpoint.trim() }), busy || !endpoint.trim()),
              button('删除地址', () => save({ endpoint: '' }), busy || !config.endpoint)),
            password('token', '服务令牌', token, config.tokenConfigured), password('googleKey', 'Google 密钥', google, config.googleConfigured)),
          button('刷新引擎与作业', reload, busy, { style: { ...control, marginTop: 8 } }),
          h('div', { style: ocrRow },
            h('label', null, '识别材料 ', h('select', { style: { ...control, maxWidth: '100%' }, 'aria-label': '识别材料', value: path || '',
              onChange: e => { setChosen(e.target.value); reset() } }, names.length ? names.map(p => option(p)) : option('', '请先选择材料'))),
            field('engine', '单件引擎', [option('default', '跟随默认 · ' + (engineNames[config?.defaultEngine] || '—')), choices]),
            button('恢复跟随默认', () => { reset(); setParams({ ...params, engine: 'default' }) }, params.engine === 'default')),
          h('div', { style: ocrRow },
            field('pages', '识别页码', null, { placeholder: '全部或 1,3-5', style: { ...control, width: 130 } }),
            field('dpi', '分辨率', null, { ...number, min: 72, max: 600 }), 'dpi',
            field('language', '语言', ['chi_sim+eng', 'chi_sim', 'eng'].map(v => option(v)), engine === 'pp-ocrv6' ? { value: 'chi_sim+eng', disabled: true } : {}),
            field('psm', 'Tesseract PSM', [3,4,5,6,7,8,9,10,11,13].map(v => option(v)), { disabled: engine !== 'local' }),
            field('priority', '优先级', [option('user-active', '前台'), option('background', '后台')]),
            toggle('移除页眉页脚', params.removeHeaders, v => { reset(); setParams({ ...params, removeHeaders: v }) }),
            toggle('裁剪区域（像素）', params.crop, v => { reset(); setParams({ ...params, crop: v }) })),
          params.crop && h('div', { style: ocrRow }, field('x', '左', null, number), field('y', '上', null, number),
            field('width', '宽', null, { ...number, min: 1 }), field('height', '高', null, { ...number, min: 1 })),
          h('div', { style: ocrRow }, authorize(engine, false),
            button('开始 OCR', start, !loaded || busy || !path || !available(engine) || (remote(engine) && consent !== 'external')),
            config && !available(engine) && '引擎不可用，请检查全局配置。')),
        error && h('p', { role: 'alert', style: { color: color.danger } }, error),
        job && h('div', null,
          h('div', { style: ocrRow },
            h('select', { style: { ...control, maxWidth: '100%' }, value: job.id, 'aria-label': 'OCR 作业', disabled: busy,
              onChange: e => { reset(); setId(e.target.value) } },
              jobs.map(j => option(j.id, j.path + ' · ' + ocrState[j.status] + ' · ' + j.id))),
            runningOcr(job) && button('取消 OCR', () => run(async () => acceptJob((await wcall('/materials/cancel', { caseId, id: job.id })).job)), busy),
            canRetry && authorize(retryEngine, true), canRetry && button('重试缺页', () => retry(), retryDisabled)),
          h('p', null, ocrState[job.status] + ' · 原件 ' + (job.total ?? '待核') + ' 页 · 已选 ' + (job.selected.join(', ') || '全部') + ' · 缺页 ' + (job.missing.join(', ') || (runningOcr(job) ? '待核' : '无'))),
          job.error && h('p', { role: 'alert' }, job.error),
          job.selected.map(page => h(OcrPage, { key: job.id + ':' + page, page, job, result: job.pages.find(p => p.page === page),
            retry: canRetry ? retry : null, disabled: retryDisabled, caseId, wcall })))))
  }

  function CleanPage({ item, call }) {
    const [page,setPage]=useState(1),[choices,select]=useState([]),[data,setData]=useState(),[preview,show]=useState()
    const [busy,wait]=useState(false),[error,warn]=useState(''),[text,setText]=useState('')
    const run=async action=>{
      wait(true);warn('');setText('')
      try{
        const value=await call('watermark',{materialId:item.materialId,revision:item.revision,page,action,
          selection:choices.map(id=>({id})),previewId:preview?.previewId,confirm:action==='recognize'})
        if(action==='probe'){setData(value);select([]);show()}
        if(action==='preview')show(value)
        if(action==='recognize'){show();setText(value.text)}
      }catch(err){warn(err.message);show()}finally{wait(false)}
    }
    const picture=(content,alt)=>content&&h('img',{src:'data:image/jpeg;base64,'+content,alt,style:{width:'48%',maxHeight:450,objectFit:'contain'}})
    return h('details',null,h('summary',null,item.name+' · 保留原件去水印重识别'),
      h('p',null,'仅处理当前页可分离对象，可能包含正文或印章。请先核对前后图，临时副本识别后清理。'),
      h('label',null,'原页 ',h('input',{type:'number',min:1,value:page,disabled:busy,onChange:e=>{setPage(Number(e.target.value));setData();show();select([]);setText('')}})),
      button('读取该页',()=>run('probe'),busy||page<1),
      data&&h('div',null,picture(data.original,'原件'),picture(preview?.preview,'移除后预览'),
        data.candidates.filter(r=>r.page===page&&r.kind!=='scan').map(r=>h('label',{key:r.id,style:{display:'block'}},
          h('input',{type:'checkbox',disabled:busy,checked:choices.includes(r.id),onChange:e=>{select(e.target.checked?[...choices,r.id]:choices.filter(x=>x!==r.id));show();setText('')}}),
          r.kind+' '+(r.name||r.id)+' · 引用页 '+r.pages.join('、'))),
        button('预览选定对象',()=>run('preview'),busy||!choices.length),
        preview?.previewId&&button('确认预览并在本机重识别',()=>run('recognize'),busy)),
      error&&h('p',{role:'alert'},error),text&&h('pre',{style:ocrText},'第 '+page+' 页待核文字\n'+text))
  }

  function MaterialJobsPanel({source,wcall}){
    const [jobs,setJobs]=useState([]),[chosen,select]=useState([]),[notice,say]=useState(''),[busy,wait]=useState(false)
    const seq=useRef(0),[tick,reload]=useState(0)
    const call=(action,body={})=>wcall('/material-jobs/'+action,{caseId:source.caseId,sourceId:source.id,...body})
    useEffect(()=>{
      const current=++seq.current
      let timer
      const refresh=async()=>{
        try{
          const value=await call('list')
          if(seq.current!==current)return
          const matching=value.jobs.filter(job=>job.caseId===source.caseId&&job.volumes.every(v=>source.items.some(i=>i.materialId===v.materialId)))
          setJobs(matching)
          if(matching.some(j=>['queued','running','pausing','cancelling'].includes(j.state)))timer=setTimeout(refresh,1000)
        }catch(error){if(seq.current===current)say(error.message)}
      }
      refresh()
      return ()=>{seq.current++;clearTimeout(timer)}
    },[source.id,tick])
    const act=async(action,body={})=>{
      wait(true)
      try{
        const result=await call(action,body)
        say(result.reused?'已找到同版作业，请核对阶段结果。':'操作已受理。')
      }catch(error){say(error.message)}finally{wait(false);reload(n=>n+1)}
    }
    const choices=source.items.filter(i=>i.path&&i.revision&&['done','partial'].includes(i.status))
    const statuses={partial:'部分完成',failed:'失败',interrupted:'中断待恢复',queued:'排队',running:'执行中',paused:'已暂停',cancelled:'已取消',done:'完成'}
    return h('section',{'aria-label':'材料作业'},h('h3',null,'材料作业'),
      h('p',null,'本机摘要保留样本，未显示行未审。所有合计按源工作表各列的数值单元格计算，含隐藏行；跳过空白与首行文本表头。公式、错误或混合列不推算总额。未开启模型，不代表全案已审。'),
      choices.map(i=>h('div',{key:i.materialId},h('label',null,
        h('input',{type:'checkbox',checked:chosen.includes(i.materialId),onChange:e=>select(e.target.checked?[...chosen,i.materialId]:chosen.filter(id=>id!==i.materialId))}),i.name),
        i.extension==='.pdf'&&h(CleanPage,{item:i,call,key:i.revision}))),
      button('本机分件提取与表格核算',()=>act('extract',{materialIds:chosen,overrides:{table:true}}),busy||!chosen.length),
      button('刷新作业',()=>reload(n=>n+1),busy),
      h('p',{role:'status'},notice),
      jobs.map(job=>{
        const action=(label,name,body={})=>button(label,()=>act(name,{taskId:job.taskId,...body}),busy)
        return h('details',{key:job.taskId},h('summary',null,(statuses[job.state]||job.state)+' · '+job.createdAt+' · '+job.taskId),
          ['queued','running'].includes(job.state)&&action('暂停','pause'),
          ['queued','running','paused','pausing','interrupted'].includes(job.state)&&action('取消','cancel'),
          ['paused','interrupted','partial','failed'].includes(job.state)&&action('本机恢复未完成项','resume'),
          job.error&&h('p',null,job.error),
          job.items.map(item=>h('article',{key:item.materialId},h('b',null,item.name),
            item.state==='failed'&&action('仅重试本件失败页','recover-failed-pages',{materialId:item.materialId}),
            !['queued','running','cancelled','pausing','cancelling'].includes(job.state)&&action('重新读取原件','resume',{materialId:item.materialId,force:true}),
            item.pages.map(row=>{
              const c=row.table?.coverage
              return h('div',{key:row.page},
                h('p',null,'第 '+row.page+' 页 · '+({local:'提取',ocr:'识别',model:'页卡'}[row.phase]||'排队')+' · '+(statuses[row.state]||row.state)+' · '+row.attempts+' 次 · '+(row.error==='material_model_unavailable'?'未生成模型页卡':row.error||'')),
                c&&h('div',null,
                  h('p',null,'版本 '+row.revision+' · 头 '+c.headRows+' / 尾 '+c.tailRows+' / 关键词 '+c.keywordRows+' · 未显示 '+c.skippedRows+' 行 · 已截 '+c.clippedRows+' 行 · 字符 '+c.charBudgetUsed+'/'+c.budget),
                  c.lateKeywordRows>0&&h('p',{role:'alert'},'截断区含关键词 '+c.lateKeywordRows+' 行。请回原表核对，如 '+c.lateExamples.join('、')),
                  c.sheets.map(s=>h('section',{key:s.name},h('b',null,s.name+' '+(s.range||'空表')),
                    s.totals?.map(v=>h('p',{key:v.column},v.column+' 列 · '+(v.total===undefined?'含非数值或公式，未合计':'原表合计 '+v.total+'（'+v.count+' 项） · 样本 '+v.sample+'（'+v.sampled+' 项）'))))),
                  h('pre',{style:ocrText},row.table.digest)))
            }))))
      }))
  }


  function ExecutionPanel({caseId,navigate}){
    const [state,set]=useState(),[form,edit]=useState({}),[error,fail]=useState(''),[pending,mark]=useState([]),[result,show]=useState(),[busy,lock]=useState(false)
    const docs=async body=>{
      const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/source-versions','POST',JSON.stringify({caseId,wiki_id:'@execution',...body}))
      const row=JSON.parse(response.body)
      if(!response.ok)throw Error(row.code||row.message||'无法访问主文原件')
      return row
    }
    async function run(fn){
      lock(true);fail('');show(null)
      try{await fn()}catch(error){fail(error.message)}finally{lock(false)}
    }
    async function load(){
      const rows=await api('/execution/list?caseId='+encodeURIComponent(caseId))
      const {items}=await docs({action:'list'})
      set({...rows,files:items.filter(r=>r.source_kind==='original')})
    }
    const choose=row=>{edit(row);mark([]);show(null)}
    const field=(key,label,type)=>h('label',{style:{display:'grid',gap:6}},label,Array.isArray(type)?
      h('select',{style:control,'aria-label':label,value:form[key]||'',onChange:e=>{
        const value=e.target.value
        if(key==='judgment_doc_fid')choose({id:form.id,revision:form.revision,exec_case_no:form.exec_case_no,wiki_id:'@execution',judgment_doc_fid:value,judgment_revision:state.files.find(r=>r.documentId===value)?.revision})
        else edit({...form,[key]:value})
      }},h('option',{value:''},'请选择'),type.map(([id,text])=>h('option',{key:id,value:id},text))):
      h('input',{style:control,'aria-label':label,type:type||'text',value:form[key]??'',onChange:e=>edit({...form,[key]:e.target.value})}))
    const base={caseId,caseRevision:state?.caseRevision}
    const command=(t,fn)=>button(t,()=>run(fn),busy)
    return h('section',{style:{margin:'16px 0'}},button('本案财务',()=>navigate('juscite-revenue',{caseId})),
      command('执行案号与主文',load),error&&h('p',{role:'alert'},error),
      state&&h('fieldset',{style:{minWidth:0,border:'1px solid var(--ds-border)'},disabled:busy},
        h('legend',null,'执行字段 · 按案号分别核对'),
        state.items.map(r=>h('div',{key:r.id,className:'actions'},r.exec_case_no+' · '+r.holding_locator+' · 截至 '+r.cutoff_date+' · 已付 '+r.paid_cents+' 分',
          button('修订案号',()=>choose(r)),command('计算 '+r.exec_case_no,async()=>show((await api('/execution/calculate',{...base,id:r.id,expectedRevision:r.revision})).result)))),
        result&&h('div',null,'余额 '+result.total_yuan+' 元，计 '+result.days+' 天',result.breakdown.map(r=>h('p',{key:r.from},r.from+' 至 '+r.to+' · '+r.days+' / '+r.basis+' 天 · '+r.interest_yuan+' 元 · '+r.rate_source))),
        h('div',{className:'actions'},button('新案号',()=>choose({})),
          h('label',null,'导入主文（TXT 或 MD 可预填）',h('input',{type:'file',onChange:e=>{
            const file=e.target.files[0]
            if(!file)return
            e.target.value=''
            run(async()=>{
              if(file.size>10*1024*1024)throw Error('主文原件超过 10 MiB')
              const content=await new Promise((ok,no)=>{
                const fileReader=new FileReader()
                fileReader.onload=()=>ok(fileReader.result.split(',')[1]);fileReader.onerror=()=>no(fileReader.error);fileReader.readAsDataURL(file)
              })
              const row=await docs({action:'write',source_kind:'original',filename:file.name,content})
              await load()
              choose({wiki_id:'@execution',judgment_doc_fid:row.documentId,judgment_revision:row.revision})
            })
          }})),command('解析主文候选',async()=>{
            const parsed=await api('/execution/parse',{...form,...base})
            edit({...form,...parsed.candidates});mark(parsed.pending)
          })),
        pending.length>0&&h('p',null,'待核 '+pending.map(k=>({principal_yuan:'本金',annual_rate_percent:'年利率',deduction_order:'抵充顺序'})[k]).join('、')),
        h('div',{style:{display:'grid',gap:10,gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))'}},
          field('judgment_doc_fid','主文原件',state.files.map(r=>[r.documentId,r.filename+' v'+r.revision+' · '+r.documentId])),
          field('exec_case_no','执行案号'),field('holding_locator','主文定位或摘录'),field('principal_yuan','执行本金（元）'),field('fee_yuan','执行费用（元）'),field('paid_cents','已付款（分）'),
          field('annual_rate_percent','执行年利率（%）'),field('confirmed_source','确认依据'),field('start_date','计息起日','date'),field('cutoff_date','截点','date'),
          field('year_days','年日数',[['actual','实际年日数'],['365','365'],['360','360']]),field('date_inclusion','首尾口径',[['both','含首尾'],['start','仅含首'],['neither','均不含']])),
        h('p',null,'抵充顺序',...['fees_first','principal_first'].map((value,i)=>h('label',{key:value},
          h('input',{type:'radio',checked:form.deduction_order===value,onChange:()=>edit({...form,deduction_order:value})}),i?'先本息费':'先费息本'))),
        command('已核对主文并保存',async()=>{
          await api('/execution/save',{...form,...base,expectedRevision:form.revision||0,confirmed:true})
          choose({});await load()
        })))
  }

  function CaseMaterialJobs({ caseId }) {
    const [ocrList, setOcrList] = useState(null)
    const [registry,setRegistry]=useState(true)
    const [paths, setPaths] = useState([]), [folder, setFolder] = useState('')
    const [job, setJob] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const pollRef = useRef(null), seqRef = useRef(0)
    const wcall = async (path, body) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WAPI + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
      let result
      try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) { const e = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成'); e.payload = result; e.status = response.status; throw e }
      return result
    }
    const stopPoll = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null } }
    const poll = (jobId) => {
      stopPoll()
      const seq = ++seqRef.current
      pollRef.current = setInterval(async () => {
        try {
          const value = await wcall('/materials/job?id=' + encodeURIComponent(jobId)+'&caseId='+encodeURIComponent(caseId))
          if (seq !== seqRef.current||value.job?.caseId!==caseId||value.job.id!==jobId) return
          setJob(value.job)
          if (!['queued', 'running'].includes(value.job.status)) stopPoll()
        } catch { /* 轮询失败保留上次状态，下轮再试 */ }
      }, 1500)
    }
    useEffect(() => { // 跨案切换：作废旧轮询与本页状态
      seqRef.current += 1
      stopPoll()
      setJob(null); setPaths([]); setError(''); setNotice('')
      let active = true
      wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId)).then((value) => {
        if (!active) return
        setOcrList({ caseId, ...value })
        const latest = (value.jobs || []).find(row=>row.caseId===caseId)
        if (latest) { setJob(latest); if (['queued', 'running'].includes(latest.status)) poll(latest.id) }
      }).catch(() => { /* 作业面不可用不影响证据材料区其他功能 */ })
      return () => { active = false; seqRef.current++; stopPoll() }
    }, [caseId])
    useEffect(() => () => stopPoll(), [])
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const pickFiles = async (event) => {
      const files = [...(event.target.files ?? [])]
      if (!files.length) return
      try {
        const picked = []
        for (const file of files) {
          const localPath = await window.dsGui.getLocalFilePath(file)
          if (localPath) picked.push(localPath)
        }
        if (!picked.length) throw new Error('无法取得所选文件的本机路径，请在桌面应用中选择')
        setPaths(picked); setError('')
      } catch (e) { setError(e.message) }
    }
    const start = () => run(async () => {
      const value = await wcall('/materials/jobs', { caseId, ...(registry?{storage:'registry'}:{}), ...(paths.length ? { paths } : { directories: folder.trim() ? [folder.trim()] : [] }) })
      setJob(value.job); setNotice(value.reused ? '同批材料已在作业中，复用原作业。' : '材料作业已提交。')
      poll(value.job.id)
    })
    const cancel = () => run(async () => {
      if (!job) return
      const value = await wcall('/materials/cancel', { id: job.id })
      setJob(value.job); setNotice('已请求取消；已完成材料保留。')
    })
    const retryFailed = () => run(async () => {
      if (!job) return
      const value = await wcall('/materials/retry', { id: job.id })
      setJob(value.job); setNotice('失败/缺页件已重新排队；成功件直接复用缓存。')
      poll(value.job.id)
    })
    const retryOne = (materialId) => run(async () => {
      if (!job) return
      const value = await wcall('/materials/retry', { id: job.id, materialId })
      setJob(value.job); poll(value.job.id)
    })
    const refresh = () => run(async () => {
      const value = await wcall('/materials/refresh', { caseId, ...(folder.trim() ? { root: folder.trim() } : {}) })
      const scan = value.scan || {}
      setNotice(`扫描完成：新增 ${scan.added ?? 0} · 更新 ${scan.updated ?? 0} · 移动 ${scan.moved ?? 0} · 删除 ${scan.deleted ?? 0}` + ((scan.warnings || []).length ? ` · 警告 ${(scan.warnings).length} 条（见明细）` : ''))
    })
    const relink = () => run(async () => {
      if (!folder.trim()) throw new Error('请先在目录框填写新的本机案件目录')
      const value = await wcall('/materials/relink', { caseId, newRoot: folder.trim() })
      setNotice(`已重链到 ${value.caseRoot}；登记材料 ${value.materials} 份。`)
    })
    const shortPath = (value) => String(value).split(/[\\/]/).at(-1)
    return h('section', { 'data-material-jobs': true, 'aria-label': '材料解析作业', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 14 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('label', { style: control }, '选材料文件 ', h('input', { type: 'file', multiple: true, style: { maxWidth: 220 }, onChange: pickFiles, 'aria-label': '选择本机材料文件' })),
        h('input', { value: folder, onChange: (e) => setFolder(e.target.value), placeholder: '或明确本机材料目录（绝对路径）', 'aria-label': '本机材料目录', style: { ...control, flex: '1 1 220px' } }),
        h('label',null,h('input',{type:'checkbox',checked:registry,onChange:e=>setRegistry(e.target.checked)}),'现案卷文件区（取消勾选使用旧案卷路径）'),
        button('开始解析', start, busy || (!paths.length && !folder.trim()), { 'aria-label': '开始材料解析' }),
        button('暂停取消', cancel, busy || !job || !['queued', 'running'].includes(job.status)),
        button('重试失败', retryFailed, busy || !job),
        button('刷新扫描', refresh, busy),
        button('重链目录', relink, busy || !folder.trim())),
      job?.caseId===caseId&&['completed','partial'].includes(job.status)&&h(MaterialJobsPanel,{key:job.id,source:job,wcall}),
      h(CaseOcr, { key: caseId, caseId, wcall, initial: ocrList?.caseId === caseId ? ocrList : null }),
      paths.length > 0 && h('p', { style: { color: color.muted, margin: '6px 0 0' } }, `已选 ${paths.length} 件：${paths.map(shortPath).join('、')}`),
      error && h('p', { role: 'alert', style: { color: color.danger, margin: '6px 0 0' } }, error),
      notice && h('p', { role: 'status', style: { color: color.muted, margin: '6px 0 0' } }, notice),
      job && h('div', null,
        h('p', { style: { color: color.muted, margin: '8px 0 4px' } }, `作业 ${job.id} · ${itemStatusNames[job.status] || job.status} · 第 ${job.attempt} 轮 · ${job.message || ''}`),
        h('ul', { style: { listStyle: 'none', margin: 0, padding: 0 } }, job.items.map((item) => h('li', { key: item.materialId, style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
          h('span', null, `${item.name} · ${itemStatusNames[item.status] || item.status}${item.cached ? '（缓存复用）' : ''}`),
          h('span', { style: { color: color.muted } }, ` · 覆盖 ${(item.pages || []).filter((row) => row.source === 'text-layer' || row.source === 'ocr').length}/${(item.pages || []).length} 页${(item.missing || []).length ? ` · 缺页 ${item.missing.join('、')}` : ''}${item.encryption && item.encryption.state !== 'none' ? ` · 加密：${item.encryption.state}${item.encryption.reason ? '（' + item.encryption.reason + '）' : ''}` : ''}`),
          ['failed', 'partial', 'rejected', 'cancelled', 'interrupted'].includes(item.status) && h('div', { style: { color: color.danger } }, item.error?.message || itemStatusNames[item.status]),
          ['failed', 'partial', 'rejected', 'cancelled', 'interrupted'].includes(item.status) && button('单件重识别', () => retryOne(item.materialId), busy, { 'aria-label': '重识别 ' + item.name }))))))
  }

  /* K0099 七路同案动作路由表：[key, 标签, 目标应用 page key, 是否就绪]。
     files/tasks/documents/contracts 四路现接线；analysis/prosecution/cross-exam
     等本组阅卷/举证/质证包（P07-W07 等）就绪后由对应包改 ready=true。 */
  const CASE_ACTION_ROUTES = [
    ['files', '证据材料', 'juscite-cases-workbench', true],
    ['tasks', '关联待办', 'butler-tasks', true],
    ['analysis', '阅卷动作', 'juscite-cases-workbench', false],
    ['prosecution', '举证动作', 'juscite-cases-workbench', false],
    ['cross-exam', '质证动作', 'juscite-cases-workbench', false],
    ['documents', '文书起草', 'docs-writing', true],
    ['contracts', '合同审查', 'case-nonlit', true],
  ]

  /* P07-W01 U0144 阅卷面：案件详情左列本案材料/笔记，右列调用现材料预览
     （workspace materials jobs 页文本）。笔记带 caseId+FID+revision+原页定位
     （POST /notes/create 附 caseId/baseRevision/sourceRef），原件换版（sha256
     与定位时不同）给具名提示并展示定位时版本，允许重定位到当前版材料。 */
  function CaseReviewPanel({ caseId, evidence, notes, onChanged, busy }) {
    const [materialId, setMaterialId] = useState('')
    const [preview, setPreview] = useState(null), [previewError, setPreviewError] = useState('')
    const [noteTitle, setNoteTitle] = useState(''), [notePage, setNotePage] = useState('')
    const material = evidence.find((row) => row.id === materialId) || null
    useEffect(() => { if (materialId && !material) setMaterialId('') }, [evidence, materialId, material])
    const loadPreview = () => run(async () => {
      setPreviewError('')
      const value = await wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId))
      const items = (value.jobs || []).flatMap((job) => job.items || [])
      const hit = material ? items.find((item) => item.materialId === material.id || item.name === (material.name || material.fileName)) : items[0]
      if (!hit) { setPreview(null); setPreviewError(material ? '该材料还没有解析结果；先在上方开始解析，完成后再预览。' : '本案还没有解析作业。'); return }
      const detail = await wcall('/materials/job?id=' + encodeURIComponent(hit.id ?? hit.jobId ?? ''))
      setPreview(detail.job || null)
      if (!detail.job?.items?.length) setPreviewError('解析作业还没有页文本结果。')
    })
    const run = async (fn) => { setPreviewError(''); try { await fn() } catch (e) { setPreviewError(e.message) } }
    const wcall = async (path, body) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WAPI + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
      let result
      try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) { const e = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成'); e.payload = result; throw e }
      return result
    }
    const noteWithSource = (note) => note.sourceRef ? note : null
    const createReviewNote = () => run(async () => {
      if (!material) throw new Error('先选择左侧材料，再在本页记笔记')
      const page = notePage.trim()
      const detail = await api('/workbench/case?id=' + encodeURIComponent(caseId))
      const notebookId = 'nb_' + caseId
      const contentJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: (noteTitle.trim() || `阅卷：${material.name || material.fileName}`) + (page ? `（原第 ${page} 页）` : '') }] }] })
      await api('/notes/create', { notebookId, title: (noteTitle.trim() || `阅卷：${material.name || material.fileName}`).slice(0, 100), contentJson, caseId, sourceRef: { materialId: material.id, ...(page ? { page } : {}), revision: material.sha256 || '' } })
      setNoteTitle(''); setNotePage('')
      await onChanged()
    })
    const notesWithSource = (notes || []).filter(noteWithSource)
    const currentSha = material?.sha256 || ''
    return h('section', { 'data-case-review': true, 'aria-label': '阅卷面', style: { borderTop: `1px solid ${color.border}`, marginTop: 16, paddingTop: 14, display: 'grid', gridTemplateColumns: 'minmax(210px, 1fr) minmax(260px, 1.4fr)', gap: 16 } },
      h('div', null,
        h('h4', { style: { margin: '0 0 8px', fontSize: 14 } }, '本案材料'),
        evidence.length === 0 && h('p', { style: { color: color.muted } }, '本案还没有登记材料；先在上方登记原件。'),
        evidence.map((row) => h('div', { key: row.id, style: { padding: '6px 0', borderBottom: `1px solid ${color.border}` } },
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'review-material', checked: materialId === row.id, onChange: () => setMaterialId(row.id), 'aria-label': '选择材料 ' + (row.name || row.fileName) }),
            h('span', null, row.name || row.fileName)),
          h('span', { style: { color: color.muted, fontSize: 12 } }, row.sha256 ? '完整性已记录' : ''))),
        h('h4', { style: { margin: '14px 0 8px', fontSize: 14 } }, '本案笔记（带原材料定位）'),
        (notes || []).length === 0 && h('p', { style: { color: color.muted } }, '本案还没有笔记。'),
        (notes || []).map((note) => h('div', { key: note.id, style: { padding: '6px 0', borderBottom: `1px solid ${color.border}` } },
          h('span', null, note.body.split('\n')[0].slice(0, 60) || '（笔记）'),
          note.sourceRef && h('span', { style: { display: 'block', color: color.muted, fontSize: 12 } },
            `定位：${note.sourceRef.materialId}${note.sourceRef.page !== undefined && note.sourceRef.page !== '' ? ' · 第 ' + note.sourceRef.page + ' 页' : ''}${note.sourceRef.revision ? ' · 记录版本 ' + String(note.sourceRef.revision).slice(0, 8) : ''}`
            + (materialId === note.sourceRef.materialId && note.sourceRef.revision && currentSha && note.sourceRef.revision !== currentSha ? ' · ⚠ 原材料已换版' : '')),
          note.sourceRef && h('button', { type: 'button', style: { marginTop: 4 }, onClick: () => { const target = evidence.find((row) => row.id === note.sourceRef.materialId); if (target) { setMaterialId(target.id); if (!preview) loadPreview() } else setPreviewError(`定位的材料（${note.sourceRef.materialId}）不在本案材料列表，可能已移出；记录版本 ${String(note.sourceRef.revision || '').slice(0, 8)}。`) } }, '回跳原材料原页'))),
        h('form', { style: { marginTop: 10, display: 'grid', gap: 6 }, onSubmit: (e) => { e.preventDefault(); createReviewNote() } },
          h('input', { value: noteTitle, onChange: (e) => setNoteTitle(e.target.value), placeholder: '笔记首句（可留空）', 'aria-label': '阅卷笔记内容', style: control }),
          h('input', { value: notePage, onChange: (e) => setNotePage(e.target.value), placeholder: '原页码（可留空）', 'aria-label': '阅卷笔记原页码', style: control }),
          h('button', { type: 'submit', disabled: busy || !material, style: control }, '在当前材料本页记笔记'))),
      h('div', null,
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
          h('h4', { style: { margin: 0, fontSize: 14 } }, '材料预览'),
          h('button', { type: 'button', onClick: loadPreview, disabled: busy }, '读取现材料预览')),
        previewError && h('p', { role: 'note', style: { color: color.danger } }, previewError),
        preview && preview.items && h('ul', { style: { listStyle: 'none', margin: 0, padding: 0, maxHeight: 260, overflow: 'auto' } }, preview.items.flatMap((item) => (item.pages || []).map((page, index) => h('li', { key: item.materialId + ':' + index, style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
          h('strong', null, `${item.name} · 第 ${index + 1} 页`),
          h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0', color: color.muted, maxHeight: 80, overflow: 'auto' } }, (page.text || '').slice(0, 400) || '（无文本层）'))))),
        preview && material && material.sha256 && h('p', { style: { color: color.muted, fontSize: 12 } }, `当前材料完整性 ${material.sha256.slice(0, 8)}；阅卷笔记按记录时版本对照，换版会具名提示。`)))
  }

  /* P15-W02：activeThreadId 由 sidebar.pages 槽 ownerProps 提供（Workbench.tsx 同款通道），
     案件页「用于本会话」绑定记忆用。 */
  /* P01-W52 问卷文件区（DAFile 三形态）：手动选件→编号/格式/权限/留存→打开/下载；
     总表逐项列数/失败（DAFileList 只首项语义由服务端标注，客户端展示 full_list 逐项）；
     filename 中文保真；答案按 revision 快照保存，退出/重试仍可打开；提交冲突保草稿
     并显示租约提示；重置问卷不删原材料/旧快照（服务端 reinitialize 只新增空快照）。 */
  function CaseInterviewFiles({ caseId, owner }) {
    const session = 'interview-' + caseId
    const actor = owner || '承办律师'
    const [files, setFiles] = useState([]), [failed, setFailed] = useState(0)
    const [picked, setPicked] = useState([]), [answers, setAnswers] = useState({ 当事人: '', 案由: '' })
    const [revision, setRevision] = useState(null), [lease, setLease] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [preview, setPreview] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const td = (content, key) => h('td', { key, style: { padding: 8, borderBottom: `1px solid ${color.border}` } }, content)
    const loadLease = async () => {
      const value = await api('/interviews/leases?session=' + encodeURIComponent(session) + '&actor=' + encodeURIComponent(actor))
      setLease(value.lease); setRevision(value.lease?.revision ?? null)
      return value
    }
    const loadFiles = async () => {
      const value = await api('/interviews/files?session=' + encodeURIComponent(session) + '&actor=' + encodeURIComponent(actor))
      setFiles(value.files || []); setFailed(value.failed || 0)
    }
    useEffect(() => { // 退出/重试仍可打开：进页即读租约+当前答案快照+总表
      let active = true
      run(async () => {
        const value = await loadLease()
        if (!active) return
        if (value.lease) {
          const snapshot = await api('/interviews/leases?session=' + encodeURIComponent(session) + '&revision=' + value.lease.revision + '&actor=' + encodeURIComponent(actor))
          if (!active) return
          if (snapshot.answers) setAnswers((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(snapshot.answers).filter(([key]) => key in prev)) }))
        }
        await loadFiles()
      })
      return () => { active = false }
    }, [caseId])
    const pickFiles = async (event) => {
      const list = [...(event.target.files ?? [])]
      if (!list.length) return
      const paths = []
      for (const file of list) {
        const localPath = await window.dsGui.getLocalFilePath(file)
        if (localPath) paths.push({ name: file.name, fromPath: localPath })
      }
      if (!paths.length) { setError('无法取得所选文件的本机路径，请在桌面应用中选择'); return }
      setPicked(paths); setError('')
    }
    const upload = () => run(async () => {
      if (!picked.length) { setError('请先选择要上传的文件'); return }
      const value = await api('/interviews/files', { session, caseId, actor, expectedRevision: revision, files: picked })
      setPicked([]); setRevision(value.revision); setNotice(`已登记 ${value.files.length} 件附件（同会话连号）。`)
      await loadFiles()
    })
    const saveAnswers = () => run(async () => {
      const token = 'a-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      const value = await api('/interviews/leases', { session, actor, expectedRevision: revision, action: { kind: 'answers', token, answers } })
      setRevision(value.revision); setNotice('问卷答案已按版本 ' + value.revision + ' 保存；附件与旧版本快照保留。')
    })
    const reinitialize = () => run(async () => {
      const value = await api('/interviews/leases', { session, actor, expectedRevision: revision, action: { kind: 'reinitialize' } })
      setRevision(value.revision); setAnswers({ 当事人: '', 案由: '' })
      setNotice(`问卷已重置（版本 ${value.revision}）；原材料 ${value.filesKept} 件与旧版本快照均未删除。`)
    })
    const openFile = (file) => run(async () => {
      const value = await api('/interviews/files/download', { session, caseId, actor, number: file.number })
      const text = value.dataBase64 && (value.mime || '').startsWith('text')
        ? atob(value.dataBase64).slice(0, 400)
        : null
      setPreview({ file, size: value.size, text, localPath: value.localPath ?? null })
    })
    const downloadFile = (file) => run(async () => {
      const value = await api('/interviews/files/download', { session, caseId, actor, number: file.number })
      if (!value.dataBase64) throw new Error('大原件沿本机路径返回：' + (value.localPath ?? ''))
      const bytes = Uint8Array.from(atob(value.dataBase64), (ch) => ch.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: value.mime || 'application/octet-stream' }))
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = value.filename
      document.body.appendChild(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      setNotice('已下载：' + value.filename)
    })
    return h('div', { 'data-interview-files': true },
      h('p', { style: { color: color.muted } }, '问卷会话：按 DAFile 单件/集合/列表三形态登记与打开；会话强租约内单人可写，冲突时草稿保留。'),
      h(CaseInterviewCrypto, { api, actor }),
      lease && h('p', { style: { color: color.muted } }, `当前版本 ${revision} · 租约持有者 ${lease.actor} · 至 ${new Date(lease.leaseUntil).toLocaleTimeString()}`),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 8 } }, error, error.includes('租约') || error.includes('另一窗口') ? '（草稿已保留，请核对版本后重试）' : ''),
      notice && h('div', { role: 'status', style: { color: color.muted, marginBottom: 8 } }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 } },
        h('input', { type: 'file', multiple: true, onChange: pickFiles, 'aria-label': '选择问卷附件', style: { ...control, padding: 4 } }),
        button('登记附件', upload, busy || !picked.length),
        picked.length ? h('span', { style: { color: color.muted } }, `待登记 ${picked.length} 件：${picked.map((item) => item.name).join('、')}`) : null),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', marginBottom: 10 } },
        h('label', { style: { display: 'grid', gap: 4 } }, '当事人', h('input', { 'aria-label': '问卷·当事人', value: answers.当事人, style: control, onChange: (e) => setAnswers({ ...answers, 当事人: e.target.value }) })),
        h('label', { style: { display: 'grid', gap: 4 } }, '案由', h('input', { 'aria-label': '问卷·案由', value: answers.案由, style: control, onChange: (e) => setAnswers({ ...answers, 案由: e.target.value }) })),
        button('保存答案', saveAnswers, busy), button('重置问卷', reinitialize, busy),
        button('刷新', () => run(async () => { await loadLease(); await loadFiles() }), busy)),
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['编号', '文件名', '格式', '大小', '权限', '留存', '页数/失败', '操作'].map((text) => h('th', { key: text, style: { textAlign: 'left', padding: 8, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)))),
        h('tbody', null, files.map((file) => h('tr', { key: file.number },
          td(file.number), td(file.filename), td((file.meta?.extension || file.mime || '').slice(0, 28)), td(`${file.size} 字节`),
          td(file.private ? '私有（名单/会话）' : '会话共享（仍需认证）'), td(file.persistent ? '留存成品' : '会话临时'),
          td(file.meta?.pagesError ? `失败：${file.meta.pagesError}` : file.meta?.pages != null ? String(file.meta.pages) + ' 页' : Array.isArray(file.meta?.perPage) ? `逐页 ${file.meta.perPage.filter((item) => item.ok).length}/${file.meta.perPage.length}` : '—'),
          td(h('div', { style: { display: 'flex', gap: 6 } }, button('打开', () => openFile(file), busy, { 'aria-label': '打开 ' + file.filename }), button('下载', () => downloadFile(file), busy, { 'aria-label': '下载 ' + file.filename })))))))),
      files.length === 0 ? h('p', { style: { color: color.muted, padding: '10px 0' } }, '本会话还没有登记附件。') : h('p', { style: { color: color.muted } }, `共 ${files.length} 件${failed ? `，其中 ${failed} 件元数据失败（列 unknown，不冒真实页数）` : ''}；列表形态的 size/path 只取首件（服务端标注 firstItemOnly），逐项见上表。`),
      preview && h('div', { 'data-interview-preview': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginTop: 10 } },
        h('strong', null, preview.file.filename), h('span', { style: { color: color.muted } }, ` · ${preview.size} 字节 · 编号 ${preview.file.number}`),
        preview.text ? h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', marginTop: 8 } }, preview.text) : h('p', { style: { color: color.muted, marginTop: 6 } }, '二进制附件不内联预览；用「下载」取原件。' + (preview.localPath ? '（大原件本机路径：' + preview.localPath + '）' : '')),
        button('关闭预览', () => setPreview(null), busy)))
  }
  /* P01-W53 回邮短码面板（A0517/A0538）：短码地址管理（生成/停用/用途/允许参与人/
     过期时间）与待核草稿列表（声明来源标记、确认/驳回、签名邮件 signatureIntegrity/
     certificateTrust 与原 raw 下载）；解析失败件显示具名错误码并保原件入口。
     会话与 CaseInterviewFiles 同一约定 interview-<caseId>；确认/驳回走
     /mail/inbox/*（interviews 消费面：确认才写问卷答案 revision，驳回不改）。 */
  function CaseMailPanel({ caseId, owner }) {
    const session = 'interview-' + caseId
    const actor = owner || '承办律师'
    const [aliases, setAliases] = useState([]), [items, setItems] = useState([])
    const [form, setForm] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      const [a, box] = await Promise.all([api('/mail/aliases'), api('/mail/inbox?session=' + encodeURIComponent(session))])
      setAliases(a.aliases); setItems(box.items)
    }
    useEffect(() => { run(load) }, [caseId])
    const freshAlias = () => ({ alias: '', case_id: caseId, session_id: session, purpose: '', allowed_participants: '', expires_at: '' })
    const saveAlias = () => run(async () => {
      const participants = form.allowed_participants.split(/[,;\s]+/).filter(Boolean)
      const value = await api('/mail/aliases/save', { ...form, allowed_participants: participants, expires_at: form.expires_at ? Number(new Date(form.expires_at).getTime()) : undefined })
      setForm(null); await load()
      setNotice('短码地址 ' + value.alias.alias + ' 已保存；发件人不在允许名单的来信保持普通邮件，不生成待核草稿。')
    })
    const disableAlias = (row) => run(async () => {
      await api('/mail/aliases/save', { ...row, allowed_participants: row.allowedParticipants, active: false })
      await load(); setNotice('短码 ' + row.alias + ' 已停用；停用后来信按普通邮件处理。')
    })
    const decide = (item, action) => run(async () => {
      const value = await api('/mail/inbox/' + action, { id: item.id, actor })
      await load()
      setNotice(action === 'confirm'
        ? `待核草稿已确认写入问卷答案版本 ${value.revision}（键 ${value.draftKey}）。`
        : '待核草稿已驳回；不写入问卷答案，原邮件与附件保留可查。')
    })
    const downloadRaw = (mail) => run(async () => {
      const value = await api('/mail/export?id=' + encodeURIComponent(mail.id))
      const bytes = Uint8Array.from(atob(value.base64), (ch) => ch.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: value.contentType || 'message/rfc822' }))
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = value.filename
      document.body.appendChild(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      setNotice('已导出原邮件 EML：' + value.filename)
    })
    const field = (label, key, type = 'text') => h('label', null, label, h('input', { 'aria-label': label, type, value: form[key] ?? '', onChange: (e) => setForm({ ...form, [key]: type === 'date' ? e.target.value : e.target.value }) }))
    const statusNames = { pending: '待核', confirmed: '已确认', rejected: '已驳回' }
    const IncomingItem = (item) => {
      const mail = item.mail
      const children = [
        h('strong', null, mail?.subject || '未命名邮件'),
        h('span', { style: { color: color.muted } }, ` · ${statusNames[item.status] || item.status} · 声明来源：${item.declaredFrom}（未认证） · 短码 ${item.alias}`),
      ]
      if (mail?.signatureIntegrity) {
        children.push(h('p', { 'data-mail-signature': mail.id }, `签名完整性：${mail.signatureIntegrity} · 证书信任：${mail.certificateTrust}（未配置信任链，不推签名人法律身份）`))
      }
      if (mail?.parseError) {
        children.push(h('p', { role: 'note', style: { color: color.danger } }, '解析错误：' + mail.parseError + '（原件已保留，可用下方入口导出）'))
      }
      children.push(h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '8px 0' } }, (mail?.text || '').slice(0, 400)))
      if (mail?.attachments?.length) {
        children.push(h('p', { style: { color: color.muted } }, '附件：' + mail.attachments.map((row) => row.name + '（' + row.bytes + ' 字节，' + row.content_type + '）').join('、')))
      }
      children.push(h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        button('导出原邮件', () => downloadRaw(mail), busy),
        item.status === 'pending' ? button('确认采纳为问卷答案', () => decide(item, 'confirm'), busy, { style: primaryControl }) : null,
        item.status === 'pending' ? button('驳回', () => decide(item, 'reject'), busy) : null,
        item.status !== 'pending' && h('span', { style: { color: color.muted } }, `${item.decidedBy || ''} 于 ${item.decidedAt ? new Date(item.decidedAt).toLocaleString() : ''}` + (item.revisionApplied ? ` · 已写入答案版本 ${item.revisionApplied}` : ''))))
      return h('li', { key: item.id, style: { margin: '12px 0', padding: 10, border: `1px solid ${color.border}`, borderRadius: 6 } }, children)
    }
    return h('div', { 'data-case-mail-panel': true },
      h('p', { style: { color: color.muted } }, '当事人回邮到案件短码地址时，邮件原样入库并挂进本问卷会话形成待核草稿；律师确认后才写入问卷答案，驳回不影响原邮件。发件地址只作声明来源，不认证真人身份。'),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 8 } }, error),
      notice && h('div', { role: 'status', style: { color: color.muted, marginBottom: 8 } }, notice),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
        button('生成短码地址', () => setForm(freshAlias()), busy),
        button('刷新', load, busy)),
      form && h('form', { 'aria-label': '短码地址表单', onSubmit: (e) => { e.preventDefault(); saveAlias() }, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginBottom: 12, display: 'grid', gap: 8 } },
        field('短码（本地部分，不含@）', 'alias'), field('用途', 'purpose'), field('允许参与人（逗号分隔邮箱）', 'allowed_participants'), field('过期日期', 'expires_at', 'date'),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: primaryControl, disabled: busy }, '保存短码地址'), button('取消', () => setForm(null), busy))),
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['短码地址', '用途', '允许参与人', '过期', '状态'].map((text) => h('th', { key: text, style: { textAlign: 'left', padding: 8, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)))),
        h('tbody', null, aliases.map((row) => h('tr', { key: row.alias },
          h('td', { style: leadCell }, row.alias + '@（收件短码）'),
          h('td', { style: leadCell }, row.purpose || '—'),
          h('td', { style: leadCell }, row.allowedParticipants.join('、')),
          h('td', { style: leadCell }, row.expires_at ? new Date(row.expires_at).toLocaleDateString() : '不过期'),
          h('td', { style: leadCell }, row.active ? button('停用', () => disableAlias(row), busy) : '已停用')))))),
      aliases.length === 0 && h('p', { style: { color: color.muted, padding: '10px 0' } }, '本案件还没有生成短码地址。'),
      h('h3', { style: { marginTop: 18 } }, '待核草稿（未确认不进问卷答案）'),
      items.length === 0 ? h('p', { style: { color: color.muted } }, '本会话还没有回邮草稿。') : h('ul', null, items.map(IncomingItem)))
  }
  function AttentionStrip({caseId,asOf,onFilter,onJump,busy}) {
    const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false)
    const path='/workbench/attention?'+new URLSearchParams({asOf,caseId:caseId||''})
    useEffect(()=>{
      let active=true
      api(path).then(value=>{if(active)setData(value)}).catch(e=>{if(active)setError(e.message)})
      return ()=>{active=false}
    },[path])
    const more=async()=>{
      setLoading(true)
      try{
        const rows=[...data.rows]
        let page=1,remaining=data.remaining
        while(remaining){
          const next=await api(path+'&page='+(++page))
          if(next.total!==data.total||Object.keys(next.partial).join()!==Object.keys(data.partial).join())throw new Error('提醒已变动，请刷新')
          rows.push(...next.rows);remaining=next.remaining
        }
        setData({...data,rows,remaining:0})
      }catch(e){setError(e.message)}finally{setLoading(false)}
    }
    if(error)return h('p',{role:'alert'},'关注事项未核：'+error)
    if(!data)return h('p',null,'正在读取关注事项…')
    const names={node:'工作节点',deadline:'法律期限',hearing:'庭期'}
    return h('section',{'aria-label':'近期关注事项'},
      h('strong',null,caseId?'本案关注事项':'工作节点 · '+data.asOf),
      !caseId&&data.counts&&Object.entries({overdue:'逾期',today:'今日',next7:'七日内'}).map(([key,label])=>button(label+' '+data.counts[key],()=>onFilter({dueWindow:key,asOf:data.asOf}),busy,{key})),
      data.counts&&h('small',null,' 未登记或无效日期 '+data.missingDueDate+' 项'+(caseId?'':'。法律期限与庭期请进单案复核。')),
      Object.entries(data.partial).map(([key,reason])=>h('p',{key,role:'alert'},names[key]+'未核：'+reason)),
      h('details',null,h('summary',null,'可核提醒 '+data.total+' 条'),
        data.rows.map(row=>h('div',{key:row.kind+row.id,'data-source-key':row.sourceKey},button(row.due+' · '+names[row.kind]+' · '+row.caseTitle+' · '+row.title,()=>onJump(row),busy))),
        data.remaining>0&&button('其余 '+data.remaining+' 条',more,loading)))
  }
  function AccessPanel({caseId,refresh}) {
    const [scope,setScope]=useState(null),[members,setMembers]=useState([]),[teams,setTeams]=useState([])
    const [target,setTarget]=useState(''),[role,setRole]=useState('viewer'),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
    const [firm,setFirm]=useState(''),[name,setName]=useState(''),[type,setType]=useState('lawyer'),[member,setMember]=useState('')
    const load=async()=>{
      const value=await api('/access/preview')
      setScope(value)
      if(value.admin){
        setMembers((await api('/org/members')).members)
        setTeams((await api('/org/teams')).teams)
      }
    }
    useEffect(()=>{load().catch(e=>setNotice(e.message))},[caseId])
    const send=async(path,body)=>{
      setBusy(true);setNotice('')
      try{await api(path,body);await load();await refresh();setNotice('已按当前授权刷新')}
      catch(e){setNotice(e.message)}finally{setBusy(false)}
    }
    const teamId=target.startsWith('team:')?target.slice(5):''
    const grant=revoke=>send(teamId?'/org/case-grants':'/access/grants',{caseId,role,revoke,...(teamId?{teamId}:{principalId:target})})
    const people=members.map(m=>h('option',{key:m.id,value:m.id},m.displayName||m.id))
    return h('details',null,h('summary',null,'案件访问与组织'),
      scope&&h('p',null,scope.admin?'团队管理':scope.identity_basis==='team'?'团队成员':'个人模式 · 不提供人员隔离',' · 当前可见 '+scope.caseIds.length+' 案'),
      h('p',null,scope?.caseIds.join('、')),
      scope?.admin&&h('div',null,
        h('input',{style:control,placeholder:'律所名称',value:firm,onChange:e=>setFirm(e.target.value)}),
        h('input',{style:control,placeholder:'团队名称',value:name,onChange:e=>setName(e.target.value)}),
        h('select',{value:type,onChange:e=>setType(e.target.value)},h('option',{value:'lawyer'},'律师团队'),h('option',{value:'business'},'业务团队')),
        button('建立团队',()=>send('/org/teams',{firm,name,type}),busy||!name||!firm),
        h('p',null,'选择授权对象'),
        h('select',{style:control,value:target,onChange:e=>setTarget(e.target.value)},h('option',{value:''},'选择成员或团队'),people,teams.map(t=>h('option',{key:t.id,value:'team:'+t.id},t.firm+' / '+t.name+' · '+t.type))),
        teamId&&h('span',null,h('select',{value:member,onChange:e=>setMember(e.target.value)},h('option',{value:''},'团队成员'),people),
          ...[false,true].map(remove=>button(remove?'移出':'加入',()=>send('/org/members',{teamId,principalId:member,remove}),busy||!member,{key:String(remove)}))),
        caseId&&h('div',null,h('select',{style:control,value:role,onChange:e=>setRole(e.target.value)},
          ...Object.entries({viewer:'仅读',assistant:'查看与编辑',reviewer:'查看与复核',owner:'管理、复核与导出'}).map(([id,label])=>h('option',{key:id,value:id},label))),
          button('授权本案',()=>grant(false),!target||busy),button('撤销本案授权',()=>grant(true),!target||busy))),
      notice&&h('p',{role:'status'},notice))
  }
  function WallsPanel({caseId,refresh}) {
    const [state,setState]=useState(null),[input,setInput]=useState(''),[reason,setReason]=useState(''),[members,setMembers]=useState([])
    const [inside,setInside]=useState([]),[message,setMessage]=useState(''),[now,setNow]=useState(Date.now()),[busy,setBusy]=useState(false)
    const load=async()=>{
      const scope=await api('/access/preview')
      if(scope.admin)setMembers((await api('/org/members')).members)
      const status=caseId?await api('/walls/status?caseId='+encodeURIComponent(caseId)):{}
      setState({...scope,...status})
    }
    useEffect(()=>{load().catch(e=>setMessage(e.message))},[caseId])
    useEffect(()=>{
      if(!state?.expiresAt)return
      const timer=setInterval(()=>{setNow(Date.now());if(Date.now()>=state.expiresAt){clearInterval(timer);refresh()}},1000)
      return ()=>clearInterval(timer)
    },[state?.expiresAt])
    const send=async(action,extra={})=>{
      setBusy(true)
      try{
        const result=await api('/walls/'+action,{caseId:caseId||input,reason,expectedRevision:state.revision,insiders:inside,...extra})
        setMessage(result.expiresAt?'临时访问至 '+new Date(result.expiresAt).toLocaleTimeString():'已登记，法律结论仍待核')
        await refresh();await load()
      }catch(e){setMessage(e.message)}finally{setBusy(false)}
    }
    if(!caseId&&!state?.admin)return null
    return h('details',null,h('summary',null,caseId?'隔离墙与利冲放行':'申请临时访问'),
      state&&h('div',null,
        !caseId&&h('input',{value:input,onChange:e=>setInput(e.target.value),placeholder:'案件 ID',style:control}),
        h('input',{value:reason,onChange:e=>setReason(e.target.value),style:control,placeholder:'管理理由（破窗至少十字）'}),
        state.admin&&!caseId&&button('申请破窗 30 分钟',()=>send('break-glass'),busy||!input||reason.trim().length<10),
        state.admin&&caseId&&h('div',null,h('p',null,state.walled?'隔离中，墙外命中仅显示受限信息':'未建墙'),
          members.map(m=>h('label',{key:m.id},h('input',{type:'checkbox',checked:inside.includes(m.id),onChange:e=>setInside(e.target.checked?[...inside,m.id]:inside.filter(id=>id!==m.id))}),m.displayName||m.id)),
          button('保存墙内名单',()=>send('set'),busy||!inside.length),button('撤墙',()=>send('remove'),busy||!state.walled),
          state.expiresAt&&button('撤销临时访问 · 余 '+Math.max(0,Math.ceil((state.expiresAt-now)/1000))+' 秒',()=>send('revoke'),busy)),
        caseId&&h('div',null,h('p',null,state.identity_basis==='local_single_user'?'个人模式，仅单人确认，无隔离保证':'团队双人放行',' · '+state.status),
          button('启用或重跑利冲检查',()=>send('scan'),busy),
          state.status==='pending'&&['approve','reject'].map(decision=>button(decision==='approve'?'放行':'拒绝',()=>send('decide',{decision}),busy||!reason.trim(),{key:decision})),
          button('声明继续承办',()=>send('declare',{action:'undertake'}),busy),button('声明对外定稿',()=>send('declare',{action:'finalize'}),busy))),
      message&&h('p',{role:'status'},message))
  }
  function JurisdictionSelectRegion({caseId,onAskAgent}) {
    const [packs,setPacks]=useState([]),[codes,setCodes]=useState([]),[busy,setBusy]=useState(true)
    const [topic,setTopic]=useState('AI'),[court,setCourt]=useState(''),[error,setError]=useState('')
    useEffect(()=>{
      let live=true
      Promise.all([api('/asset-bindings?assetType=jurisdiction&caseId='+encodeURIComponent(caseId)),
        (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-legal/jurisdictions','GET')
      ]).then(([data,res])=>{
        if(!live)return
        if(!res.ok)throw new Error('法域目录不可用')
        setPacks(JSON.parse(res.body).packs);setCodes(data.bindings.map(row=>row.assetId));setBusy(false)
      }).catch(e=>{if(live)setError(e.message)})
      return ()=>{live=false}
    },[caseId])
    const save=async next=>{
      setBusy(true);setError('')
      try{await api('/asset-bindings',{caseId,assetType:'jurisdiction',source:'manual',codes:next});setCodes(next)}
      catch(e){setError(e.message)}finally{setBusy(false)}
    }
    const ask=async()=>{
      const skill=topic.trim().toUpperCase()==='AI'?'ai-rule-catcher':'any-rule-catcher'
      try{
        await onAskAgent('$'+skill+' 请用 search_skills、load_skill 加载该技能，未获授权则停止。调用 rule_table_run 获取四层采集要求并按要求回填，逐条展示来源、缺口和版本差异。仅使用已授权资源，外查不得送案情。案件和范围参数：'+JSON.stringify({caseId,codes,court:court.trim(),topic:topic.trim()}))
      }catch(e){setError(e.message)}
    }
    return h('details',null,h('summary',null,'法域假设（待核） · '+(codes.join(' / ')||'未选')),
      h('p',null,'选择不确定准据法。仅授权侧会话后才执行检索。'),
      packs.map(row=>h('label',{key:row.code,style:{display:'block'}},
        h('input',{type:'checkbox',disabled:busy,checked:codes.includes(row.code),onChange:e=>save(e.target.checked?[...codes,row.code]:codes.filter(c=>c!==row.code))}),
        row.code+' · '+row.name+' · '+row.citationStyle+' · '+row.version)),
      button('清空法域',()=>save([]),busy||!codes.length),
      h('input',{style:control,placeholder:'法院、法官及提交事项',value:court,onChange:e=>setCourt(e.target.value)}),
      h('input',{style:control,placeholder:'单一主题，如 AI、期限或字数',value:topic,onChange:e=>setTopic(e.target.value)}),
      button('侧会话核查拘束规则',ask,busy||!onAskAgent||!court.trim()||!topic.trim()),
      error&&h('span',{role:'alert'},error))
  }
  function CasePlaybook({caseId}) {
    const [rows,setRows]=useState([]),[current,setCurrent]=useState(''),[busy,setBusy]=useState(true),[error,setError]=useState('')
    useEffect(()=>{
      let live=true
      Promise.all([api('/asset-bindings?caseId='+encodeURIComponent(caseId)),(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-skills/assets?type=playbook','GET')]).then(([data,res])=>{
        if(!live)return
        if(!res.ok)throw new Error('无法读取办案剧本目录')
        setRows(JSON.parse(res.body).assets);setCurrent(data.bindings.find(row=>row.assetType==='playbook')?.assetId||'');setBusy(false)
      }).catch(e=>{if(live)setError(e.message)})
      return ()=>{live=false}
    },[caseId])
    return h('label',null,'办案剧本 ',h('select',{style:control,disabled:busy,value:current,onChange:async e=>{
      const assetId=e.target.value
      setBusy(true);setError('')
      try{await api('/asset-bindings',{caseId,assetId});setCurrent(assetId)}catch(e){setError(e.message)}finally{setBusy(false)}
    }},h('option',{value:''},'未绑定'),current&&!rows.some(r=>r.assetId===current)&&h('option',{value:current},current+'（已缺失）'),
      ...rows.map(r=>h('option',{key:r.assetId,value:r.assetId,disabled:!r.enabled},r.title+' · '+r.assetId+' v'+r.revision+(r.enabled?'':'（停用）')))),error&&h('span',{role:'alert'},error))
  }
  function CaseThreads({caseId,activeThreadId,onSelectThread}){
    const [threads,setThreads]=useState([]),[title,setTitle]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const load=async(action,row)=>{
      setBusy(true);setError('')
      try{
        if(action)await api('/threads/'+action,{caseId,threadId:row?.thread_id||activeThreadId,expectedRevision:row?.revision,...(action==='bind'&&title.trim()?{title:title.trim()}:{})})
        setThreads((await api('/threads/list?kind=case&caseId='+encodeURIComponent(caseId))).threads)
        if(action==='bind')setTitle('')
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    useEffect(()=>{void load()},[caseId])
    return h('section',{'aria-label':'本案会话'},h('h3',null,'会话'),
      h('input',{value:title,placeholder:'人工标题（选填）',style:control,onChange:e=>setTitle(e.target.value)}),
      button('绑定当前会话',()=>load('bind'),busy||!activeThreadId),
      error&&h('p',{role:'alert'},error),
      threads.map(row=>h('div',{key:row.id},button((row.archived?'已归档 · ':'')+(row.title||row.thread_id),()=>onSelectThread(row.thread_id),!onSelectThread||busy,{'aria-current':row.thread_id===activeThreadId}),
        !row.archived&&button('归档',()=>load('archive',row),busy),button('解绑',()=>load('unbind',row),busy))))
  }
  function OutputLifecyclePanel({caseId,task,onRun,busy,openTask}){
    const [data,set]=useState(null),[note,write]=useState(''),[message,tell]=useState('')
    const [fid,setFid]=useState(''),[page,setPage]=useState('1'),[origin,source]=useState('manual')
    const version=useRef(0)
    const names={candidate:'待采纳',kept:'已采纳',saved:'已保存',discarded:'已丢弃',withdrawn:'已收回',regenerating:'重新生成中',failed:'失败',cancelled:'已取消'}
    const [draft,edit]=useState(null)
    const selected=data?.output
    async function refresh(id){
      const current=++version.current
      const result=await api('/analysis/latest?'+new URLSearchParams({caseId,...(id?{id}:{})}))
      if(current===version.current){set(result);edit(null)}
    }
    useEffect(()=>{set(null);refresh(task?.outputId).catch(e=>tell(e.message));return()=>{version.current++}},[caseId,task?.outputId,task?.status])
    async function update(action,details){
      try{
        const body={caseId,id:selected?.id,base_revision:selected?.revision,...details}
        const result=await api('/analysis/'+action,body)
        if(action==='export'){
          downloadContractFile({base64:result.contentBase64,filename:'执行研判-r'+result.revision+'.'+details.format,contentType:'application/octet-stream'})
          return
        }
        await refresh(result.output.id)
        if(result.task)await openTask(result.task.taskId)
        if(action==='append')write('')
        tell('已记录')
      }catch(e){tell(e.message)}
    }
    const button=(text,click,disabled=false)=>h('button',{type:'button',key:text,onClick:click,disabled},text)
    const ended=['withdrawn','discarded'].includes(selected?.status)
    return h('section',{'aria-label':'研判产物'},
      h('h4',null,'研判产物与活动'),
      selected&&h(React.Fragment,null,
        h('p',null,names[selected.status]+' · 主档 r'+selected.sourceRevision+' · 评分 '+(selected.rating??'未评')),
        data.related.length>1&&h('label',null,'同一消息的产物 ',h('select',{value:selected.id,onChange:e=>refresh(e.target.value).catch(e=>tell(e.message))},
          data.related.map((r,i)=>h('option',{value:r.id,key:r.id},'#'+(data.related.length-i)+' '+names[r.status])))),
        !ended&&(draft===null?button('编辑正文',()=>edit(data.content)):
          h('div',null,h('textarea',{'aria-label':'修订研判正文',rows:10,style:{width:'100%'},value:draft,onChange:e=>edit(e.target.value)}),
            button('保存修订',()=>update('append',{origin:'manual',text:draft,replace:true}),!draft.trim()),button('放弃修订',()=>edit(null)))),
        h('details',{open:true},h('summary',null,'已固定的正文'),h('pre',{style:{whiteSpace:'pre-wrap',maxHeight:320,overflow:'auto'}},data.content)),
        ['kept','saved','discarded','withdrawn'].filter(to=>({candidate:['kept','discarded'],kept:['saved','discarded'],saved:['withdrawn']})[selected.status]?.includes(to))
          .map(to=>button(({kept:'采纳',saved:'保存',discarded:'丢弃',withdrawn:'收回'})[to],()=>update('transition',{status:to}),busy)),
        selected.status==='saved'&&['md','docx','pdf'].map(format=>button('导出 '+format.toUpperCase(),()=>update('export',{format}))),
        !ended&&selected.id===task?.outputId&&button('重新生成',()=>onRun(selected),busy),
        !ended&&h('label',null,' 评分 ',h('select',{value:selected.rating??'',onChange:e=>update('transition',{rating:Number(e.target.value)}),disabled:busy},
          h('option',{value:'',disabled:true},'未评'),[1,2,3,4,5].map(n=>h('option',{value:n,key:n},n)))),
        h('details',null,h('summary',null,'来源与活动'),
          selected.refs.map((r,i)=>h('p',{key:i},(r.docId||r.fid)+' · 第 '+r.page+' 页 · '+(r.verification==='invalid'?'无效':'待核'))),
          data.activities.map(a=>h('p',{key:a.revision},new Date(a.createdAt).toLocaleString()+' · '+a.actor+' · '+a.action+' · r'+a.sourceRevision,' ',
            a.sourceRevision!==selected.sourceRevision&&!ended&&button('恢复为新版本',()=>update('revert',{docId:selected.docId,outputType:selected.outputType,version:a.revision}),busy))))),
      h('div',null,h('label',null,'添加原文 ',h('select',{value:origin,onChange:e=>source(e.target.value)},
        h('option',{value:'manual'},'人工记录'),h('option',{value:'selection'},'选文'),h('option',{value:'ocr'},'区域 OCR'))),
        origin!=='manual'&&h(React.Fragment,null,h('input',{'aria-label':'原件编号',value:fid,placeholder:'原件编号',onChange:e=>setFid(e.target.value)}),
          h('input',{'aria-label':'原件页码',type:'number',min:1,value:page,onChange:e=>setPage(e.target.value)})),
        h('textarea',{'aria-label':'研判补记',value:note,onChange:e=>write(e.target.value),placeholder:'仅记录原话，不自动认定为已核事实'}),
        !ended&&selected&&button('追加记录',()=>update('append',{text:note,origin,...(origin==='manual'?{}:{fid,page:Number(page)})}),!note.trim()),
        button('新建独立记录',()=>update('append',{id:undefined,messageId:crypto.randomUUID(),text:note,origin,...(origin==='manual'?{}:{fid,page:Number(page)})}),!note.trim())),
      message&&h('p',{role:'status'},message))
  }

  function ExecutionInvestigationPanel({caseId}){
    const [task,set]=useState(null),[reasons,warn]=useState([]),[docs,list]=useState([]),[ids,select]=useState([])
    const [party,subject]=useState(''),[stance,role]=useState('申请执行人'),[notice,tell]=useState('')
    const [busy,lock]=useState(false),[raw,preview]=useState(''),[model,enable]=useState(false)
    const [history,remember]=useState([])
    const generation=useRef(0)
    const status=async(id,docId)=>api('/execution-investigation/status?'+new URLSearchParams({caseId,...(id?{taskId:id}:{}),...(docId?{docId}:{})}))
    async function refresh(id){
      const t=++generation.current
      const info=await status(id)
      if(generation.current===t){set(info.task);warn(info.reasons);remember(info.history);preview('')}
    }
    useEffect(()=>{
      let active=true
      refresh().catch(e=>tell(e.message))
      const path='/v1/dsh/plugin-api/api/juscite-docs/documents?'+new URLSearchParams({caseId,limit:200})
      ;(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(path,'GET').then(res=>{
        if(!res.ok)throw Error('无法读取本案材料')
        if(active)list(JSON.parse(res.body).documents)
      }).catch(e=>{if(active)tell(e.message)})
      return()=>{active=false;generation.current++}
    },[caseId])
    async function act(action,params={}){
      lock(true);tell('');preview('')
      try{
        const path=action==='regenerate'?'/analysis/regenerate':'/execution-investigation/'+action
        const result=await api(path,{caseId,taskId:task?.taskId,base_revision:task?.revision,...params})
        await refresh(result.task.taskId)
      }catch(e){tell(e.message);await refresh(task?.taskId).catch(failure=>tell(failure.message))}
      finally{lock(false)}
    }
    function run(previous){
      if(!confirm(model?'确认将已选响应中的事实原文交给当前模型研判？':'确认本次引用范围并整理为本地草稿？'))return
      act(previous?'regenerate':'report',{confirmed:true,useModel:model,outboundApproved:model,
        ...(previous?{id:previous.id,outputRevision:previous.revision}:{})})
    }
    const button=(label,handler,disabled=busy)=>h('button',{type:'button',onClick:handler,disabled},label)
    return h('details',null,h('summary',null,'执行调查与研判'),
      h('p',null,'选择本案已保存的原始响应。缺少任一阶段时只生成阶段报告。'),
      h('label',null,'被执行人 ',h('input',{value:party,onChange:e=>subject(e.target.value)})),
      h('label',null,' 执行立场 ',h('select',{value:stance,onChange:e=>role(e.target.value)},['申请执行人','被执行人','案外人'].map(x=>h('option',{key:x},x)))),
      h('details',null,h('summary',null,'响应格式示例'),h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify({stage:'P1',party,stance,endpoint:'已核查的查询名称',
        from:'2026-01-01',to:'2026-01-31',page:1,totalPages:1,records:[{subject:party,text:'原响应记录'}]},null,2))),
      h('div',{style:{maxHeight:155,overflow:'auto'}},docs.map(d=>h('label',{key:d.id,style:{display:'block'}},
        h('input',{type:'checkbox',checked:ids.includes(d.id),onChange:e=>select(e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id))}),d.title+' · r'+d.revision))),
      button('建立调查',()=>act('start',{taskId:undefined,party,stance,sources:ids}),busy||!party.trim()||!ids.length),
      history.length>0&&h('label',null,'调查历史 ',h('select',{value:task?.taskId||'',disabled:busy,onChange:e=>refresh(e.target.value).catch(e=>tell(e.message))},
        history.map(r=>h('option',{value:r.id,key:r.id},new Date(r.updatedAt).toLocaleString()+' · '+r.id.slice(0,8))))),
      task&&h('section',{'aria-label':'调查进度'},
        h('h4',null,task.party+' · '+task.stance+' · '+({paused:'暂停',ready:'已整理',completed:task.complete?'全报告待核':'阶段报告待核',failed:'失败',running:'生成中',cancelled:'已取消',unknown:'需核查原会话'})[task.status]),
        h('p',null,task.rows.length+' 份已整理，'+task.remaining.length+' 份未处理'),
        reasons.length>0&&h('p',{role:'alert'},'引用已变化，请重建调查。'+reasons.join('；')),
        task.rows.map(r=>h('div',{key:r.docId},r.stage+' '+r.endpoint+' '+r.page+'/'+r.totalPages+' · '+(r.failed?'失败':'成功')+' · '+r.label+(r.confirmed?'（已确认）':''),
          button('原响应',()=>status(task.taskId,r.docId).then(v=>preview(v.raw)).catch(e=>tell(e.message))),
          button('更正建议名',()=>{const label=prompt('只修改结果列，原件不变',r.label);if(label)act('start',{correction:{docId:r.docId,label}})}))),
        raw&&h('pre',{style:{whiteSpace:'pre-wrap'}},raw),
        task.remaining.length>0&&button('继续整理',()=>act('start')),
        h('label',null,h('input',{type:'checkbox',checked:model,onChange:e=>enable(e.target.checked)}),'调用当前模型（需确认发送范围）'),
        task.activities?.map((event,i)=>h('p',{key:i},[event.kind,event.toolName,event.status].filter(Boolean).join(' · '))),
        task.outputType!=='skill'&&button('整理报告',()=>run(),busy||!!reasons.length||!!task.remaining.length||['running','unknown'].includes(task.status)),
        (busy||['running','paused','unknown'].includes(task.status))&&button('停止调查',()=>act('cancel'),false)),
      notice&&h('p',{role:'alert'},notice),
      h(OutputLifecyclePanel,{task,caseId,onRun:run,busy,openTask:refresh}),
      h(YuandianInvestigationPanel,{caseId}))
  }

  function CaseAnalysis({caseId,onTab}) {
    const names={material_review:'材料复核',fact_extraction:'事实提取',issue_identification:'争点识别',legal_research:'法律研究',similar_cases:'类案查找',argument_construction:'论证构建',document_drafting:'起草文书',manual_review:'人工复核',knowledge_candidate:'知识候选',local_tidy:'本地整理'}
    const states={prepared:'待运行',running:'运行中',cancelled:'已取消',failed:'失败',completed:'已完成，待核',stale_source:'输入已变，待复核'}
    const [list,setList]=useState({items:[],materials:[],workflow:[]}),[selection,select]=useState(null)
    const [detail,show]=useState(null),[notice,notify]=useState(''),[blocks,setBlocks]=useState([])
    const [validation,mode]=useState('provider'),[reason,explain]=useState(''),[paragraphs,edit]=useState([])
    const [busy,setBusy]=useState(false),[history,setHistory]=useState(false)
    const request=useRef(0),reading=useRef(0)
    const selected=selection??list.materials.map(m=>m.id)
    const get=(name,params={})=>api('/analysis/'+name+'?'+new URLSearchParams({caseId,...params}))
    const post=(name,data)=>api('/analysis/'+name,{caseId,...data})
    async function load(cursor='',past=history){
      const n=++request.current
      const result=await get(past?'history':'runs',{cursor,limit:20})
      if(n!==request.current)return
      setList(previous=>({...previous,...result,items:cursor?[...previous.items,...result.items]:result.items}))
    }
    useEffect(()=>{
      load().catch(e=>notify(e.message))
      return ()=>{request.current++;reading.current++}
    },[])
    async function inspect(runId){
      const n=++reading.current
      const item=await get('item',{runId})
      const [{reasons},{events}]=await Promise.all([get('stale',{runId}),get('trace',{runId})])
      if(n!==reading.current)return
      show({...item,reasons,events})
      edit(item.payload.paragraphs?.map(p=>p.text)||[])
      explain('')
      setList(prev=>({...prev,items:prev.items.map(row=>row.id===runId?item.run:row)}))
    }
    async function perform(task){
      setBusy(true);notify('')
      try{await task()}catch(e){notify(e.payload?.code==='analysis_not_claimable'?'已在别处运行，请刷新。':e.message)}
      finally{setBusy(false)}
    }
    async function prepare(local){
      if(local&&!window.confirm('只在本地按段整理，不调用模型。确认继续？'))return
      const result=await post(local?'local-tidy':'standard',{materialIds:selected,validation,confirmLocal:local})
      notify(result.existing?'同一输入已准备，沿用原记录。':'已准备，未发送模型请求。')
      await load();await inspect(result.run.id)
    }
    async function execute(row,cancel=false){
      if(!cancel&&!window.confirm('将向所配置的模型发送这条记录中选定的材料正文。请先核对外发授权和脱敏情况。'))return
      const data={runId:row.id,expectedRevision:row.revision,outboundApproved:!cancel}
      if(!cancel)setList(prev=>({...prev,items:prev.items.map(r=>r.id===row.id?{...r,status:'running',revision:r.revision+1}:r)}))
      try{
        const result=await post(cancel?'cancel':'run',data)
        await inspect(row.id)
        if(result.recovery==='unknown')notify('暂时无法确认回合状态，请重新查看。不会自动重发。')
      }catch(e){notify(e.payload?.code==='analysis_not_claimable'?'已在别处运行，请刷新。':e.message)}
      finally{await load().catch(e=>notify(e.message))}
    }
    const selectedRun=detail?.run
    const line={display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBottom:10}
    return h('section',{'aria-label':'案件分析记录',style:{lineHeight:1.6,overflowWrap:'anywhere'}},
      h(ExecutionInvestigationPanel,{caseId}),
      h('h3',null,'准备分析'),
      h('div',{style:line},list.workflow.map(w=>h('span',{key:w.item,style:{color:w.available?color.text:color.muted}},names[w.item]+(w.available?'':' · 未接动作')))),
      h('fieldset',{style:{border:'1px solid '+color.border,padding:12,marginBottom:12}},
        h('legend',null,'本次材料'),
        list.materials.map(m=>h('label',{key:m.id,style:{display:'block'}},h('input',{type:'checkbox',checked:selected.includes(m.id),
          onChange:e=>{select(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id));setBlocks([])}}),m.name)),
        !list.materials.length&&button('添加证据材料',()=>onTab('evidence')),
        h('div',{style:{...line,marginTop:10}},
          h('select',{style:control,'aria-label':'结构约束',value:validation,onChange:e=>mode(e.target.value)},
            h('option',{value:'provider'},'要求模型原生结构约束'),h('option',{value:'local'},'允许不支持时返回文本并在本地校验')),
          button('准备清单',()=>perform(()=>prepare(false)),busy||!selected.length),
          button('本地整理',()=>perform(()=>prepare(true)),busy||!selected.length))),
      h('div',{style:line},...['publish_analysis','deliver','write_local_doc'].map((action,i)=>button(['核对发布条件','核对交付条件','核对本地文书条件'][i],()=>perform(async()=>{
        const result=await get('blockers',{action,materialIds:selected.join(',')})
        setBlocks(result.blockers)
        if(!result.blockers.length)notify('所选动作无阻断项。')
      }),busy,{key:action}))),
      blocks.map(b=>h('div',{key:b.code},button(b.code+' · '+b.label,()=>onTab(b.target)),b.missing.ids.join('、'))),
      notice&&h('p',{role:'status'},notice),
      h('div',{style:line},h('h3',null,history?'版本历史':'工作单元'),
        button(history?'工作单元列表':'版本历史',()=>perform(async()=>{await load('',!history);setHistory(!history)}),busy),
        button('刷新分析',()=>perform(()=>load()),busy)),
      list.items.map(row=>h('div',{key:row.id,style:{...line,borderBottom:'1px solid '+color.border,paddingBottom:8}},
        h('span',null,(names[row.kind]||row.kind)+' · '+(states[row.status]||row.status)+' · v'+row.revision+' · '+new Date(row.updatedAt).toLocaleString()),
        h('small',null,(row.refs.materialIds||[]).map(id=>list.materials.find(m=>m.id===id)?.name||id).join('、')),
        row.error&&h('span',{style:{color:color.danger}},row.error.message+(row.error.retryable?' · 可重试':'')),
        row.kind==='material_review'&&['prepared','failed'].includes(row.status)&&button('运行',()=>execute(row),busy),
        row.status==='running'&&button('取消运行',()=>execute(row,true)),
        button('查看与追溯',()=>perform(()=>inspect(row.id)),busy))),
      list.nextCursor&&button('加载更多分析',()=>perform(()=>load(list.nextCursor)),busy),
      detail&&h('article',{style:{padding:14,background:color.card}},
        h('h3',null,(names[selectedRun.kind]||selectedRun.kind)+' · v'+selectedRun.revision),
        detail.recovery==='unknown'&&h('p',null,'回合状态暂时未知，未重新发送。'),
        detail.reasons.map((s,i)=>h('p',{key:i,style:{color:s.status==='unknown'?color.muted:color.danger}},
          s.status==='unknown'?'版本暂读不到':s.sourceId+' 从 '+JSON.stringify(s.from)+' 变为 '+JSON.stringify(s.to)+'，影响 '+s.affects.join('、'))),
        detail.payload.transport&&h('p',null,detail.payload.transport==='native_schema'?'原生结构约束，已本地检查':'JSON 文本，本地检查'),
        detail.payload.path&&h('p',null,'候选未通过校验 · '+detail.payload.path),
        detail.payload.items?.map(v=>h('p',{key:v.materialId},v.materialId+' · '+v.summary)),
        detail.payload.executionMode==='local_tidy'&&h('div',null,h('strong',null,detail.payload.label),
          paragraphs.map((text,i)=>h('textarea',{key:i,style:{...control,width:'100%'},'aria-label':'整理段落 '+(i+1),value:text,
            onChange:e=>edit(paragraphs.map((v,j)=>i===j?e.target.value:v))})),
          h('input',{style:control,'aria-label':'改稿原因',placeholder:'改稿原因',value:reason,onChange:e=>explain(e.target.value)}),
          button('保存整理稿',()=>perform(async()=>{
            await post('local-tidy',{confirmLocal:true,runId:selectedRun.id,expectedRevision:selectedRun.revision,reason,paragraphs})
            await inspect(selectedRun.id)
          }),busy||!reason.trim())),
        h('h4',null,'来源与操作记录'),
        h('p',null,'来源顺序 · '+(selectedRun.refs.materialIds||[]).join(' → ')),
        detail.events.length?detail.events.map(e=>h('p',{key:e.event_id},[new Date(e.created_at).toLocaleString(),e.kind,e.old_version?'v'+e.old_version+' →':'','v'+e.new_version,e.reason,e.event_id].filter(Boolean).join(' · '))):h('p',null,'缺少历史记录')),
      h(CaseAnalysisWorkUnits,{key:'w06-'+caseId,caseId,onTab}))
  }

  /* P04-W06：上游参考事实/争点/法律分析工作单元、复核-发布链、请求权过滤闸与推理复核台 */
  function CaseAnalysisWorkUnits({caseId,onTab}){
    const [notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const [facts,setFacts]=useState(null),[factEdits,setFactEdits]=useState({}),[factSel,setFactSel]=useState([])
    const [issueRun,setIssueRun]=useState(null),[issues,setIssues]=useState([]),[issueEdits,setIssueEdits]=useState({}),[issueSel,setIssueSel]=useState([])
    const [analysisRuns,setAnalysisRuns]=useState([]),[analysis,setAnalysis]=useState(null),[manualText,setManualText]=useState(''),[issueTitle,setIssueTitle]=useState('合同是否有效成立？')
    const [reasoningList,setReasoningList]=useState([]),[reasoning,setReasoning]=useState(null),[reasonEdits,setReasonEdits]=useState({}),[adoptSel,setAdoptSel]=useState([])
    const [claimsFilter,setClaimsFilter]=useState(null),[keptKeys,setKeptKeys]=useState([])
    const [deliverSel,setDeliverSel]=useState([]),[delivery,setDelivery]=useState(null),[deliverTitle,setDeliverTitle]=useState('案件分析')
    const line={display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBottom:8}
    const box={border:'1px solid '+color.border,padding:10,marginBottom:12}
    const act=async task=>{
      setBusy(true);setError('');setNotice('')
      try{await task()}
      catch(e){
        const extra=e.payload?.stale?' · '+JSON.stringify(e.payload.stale):(e.payload?.missing?' · '+JSON.stringify(e.payload.missing):(e.payload?.items?' · '+JSON.stringify(e.payload.items):''))
        setError((e.payload?.code?e.payload.code+' · ':'')+(e.message||'操作未完成')+extra)
      }finally{setBusy(false)}
    }
    const loadRuns=async()=>{
      const value=await api('/analysis/runs?caseId='+encodeURIComponent(caseId))
      setAnalysisRuns((value.items||[]).filter(r=>r.kind==='legal_analysis'))
    }
    const loadFacts=async()=>{
      const value=await api('/analysis/facts/merged?caseId='+encodeURIComponent(caseId))
      setFacts(value);setFactEdits({})
    }
    const loadIssues=async()=>{
      const list=await api('/analysis/runs?caseId='+encodeURIComponent(caseId))
      const row=(list.items||[]).filter(r=>r.kind==='issue_identification').sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0]
      if(!row){setIssueRun(null);setIssues([]);return}
      const item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(row.id))
      setIssueRun(item.run);setIssues(item.payload.issues||[]);setIssueEdits({})
    }
    const loadReasoning=async(runId)=>{
      const value=await api('/analysis/reasoning/workspace?caseId='+encodeURIComponent(caseId)+(runId?'&runId='+encodeURIComponent(runId):''))
      setReasoningList(value.snapshots||[]);setReasoning(value)
    }
    const loadAnalysis=async()=>{
      const list=await api('/analysis/runs?caseId='+encodeURIComponent(caseId))
      const rows=(list.items||[]).filter(r=>r.kind==='legal_analysis')
      setAnalysisRuns(rows)
      if(rows[0]){
        const item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(rows[0].id))
        setAnalysis(item)
      }
    }
    useEffect(()=>{
      let live=true
      ;(async()=>{
        try{await loadRuns();await loadFacts();await loadIssues();await loadReasoning();await loadAnalysis()}
        catch(e){if(live)setError(e.message)}
      })()
      return()=>{live=false}
    },[caseId])
    const factGroups=facts?.groups||[]
    const activeRun=reasoningList.find(s=>s.id===reasoning?.activeRunId)
    const readOnly=!reasoning||!activeRun||activeRun.status!=='awaiting_review'
    return h('section',{'aria-label':'上游参考分析工作单元','data-w06-workbench':true,style:{borderTop:'1px solid '+color.border,marginTop:16,paddingTop:12,lineHeight:1.55,overflowWrap:'anywhere'}},
      h('h3',null,'上游参考分析工作单元'),
      notice&&h('p',{role:'status'},notice),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),
      // (1) 事实候选区
      h('section',{'aria-label':'事实提取与复核',style:box},
        h('h4',null,'事实提取（分批·质量后验）'),
        h('p',{style:{color:color.muted}},'按选中材料分批（每请求 ≤14000 字且 ≤12 条命题），只做精确重复合并；子串/矛盾陈述保留独立候选。'),
        button('提取事实',()=>act(async()=>{
          const prepared=await api('/analysis/prepare',{caseId,kind:'fact_extraction'})
          setNotice('已准备 '+prepared.batchCount+' 批：'+((prepared.runs||[]).map(r=>'第 '+(r.refs?.batch||1)+' 批').join('、')))
          for(const run of (prepared.runs||[prepared.run])){
            await api('/analysis/run',{caseId,runId:run.id,expectedRevision:run.revision,outboundApproved:true})
          }
          await loadFacts();await loadRuns();setNotice('事实提取完成：待逐条复核与显式发布。')
        }),busy,{'data-start-fact-extraction':true}),
        factGroups.map(group=>h('div',{key:group.extractionKey,'data-fact-group':true,style:{marginTop:8}},
          h('p',null,'覆盖 '+group.coverage.coveredChars+'/'+group.coverage.totalChars+' 字 · 已完成 '+group.completedBatches+'/'+group.totalBatches+' 批 · 剩余 '+group.remainingBatches+' 批 · 精确重复合并 '+group.duplicateMerged+' 条'),
          group.pendingOnly&&h('p',{'data-pending-only':true,style:{color:color.muted}},'只有待补事项：不视为提取成功，请律师补录。'),
          group.candidates.map(c=>{
            const source=(c.sourceCandidateKeys||[])[0]||{}
            const run=group.runs.find(r=>r.runId===source.runId)
            const edit=factEdits[c.key]??{text:c.human?.text??c.text??''}
            return h('div',{key:c.key,'data-fact-key':c.key,style:{borderTop:'1px solid '+color.border,padding:'6px 0'}},
              h('div',{style:line},
                h('input',{type:'checkbox',checked:factSel.includes(c.key),onChange:e=>setFactSel(e.target.checked?[...factSel,c.key]:factSel.filter(k=>k!==c.key))}),
                h('span',{'data-category':c.category,style:{border:'1px solid '+color.border,padding:'0 6px',borderRadius:4}},({fact:'事实',legal_eval:'法律评价',unverified:'未核'}[c.category]||c.category)),
                c.pendingOnly&&h('span',{style:{color:color.muted}},'pendingOnly · 待补'),
                h('span',null,'修订 v'+(c.revision||1)),
                c.duplicateMerged>0&&h('span',null,'重复合并 '+c.duplicateMerged)),
              h('div',{style:{display:'flex',gap:12,flexWrap:'wrap'}},
                h('div',{style:{flex:'1 1 220px'}},h('small',null,'aiOriginal'),h('p',{'data-ai-original':true,style:{margin:'2px 0'}},c.aiOriginal?.text||c.text)),
                h('div',{style:{flex:'1 1 220px'}},h('small',null,'human / 律师补录'),
                  h('input',{style:{...control,width:'100%'},'aria-label':'补录或编辑事实 '+c.key,value:edit.text??'',onChange:e=>setFactEdits({...factEdits,[c.key]:{text:e.target.value}})}),
                  h('small',null,'sourceRefs '+(c.sourceRefs||[]).map(r=>r.materialId+(r.quote?'「'+String(r.quote).slice(0,20)+'」':'')).join('；')),
                  button('保存补录',()=>act(async()=>{
                    if(!source.runId||!run)throw Error('缺少来源记录，无法保存补录')
                    const value=await api('/analysis/facts/review',{caseId,runId:source.runId,factKey:source.factKey,patch:{text:edit.text},expectedRevision:run.revision})
                    setNotice('补录已保存，修订 v'+value.candidate.revision)
                    await loadFacts();await loadIssues()
                  }),busy,{'aria-label':'保存补录 '+c.key}))))
          }),
          h('div',{style:line},button('发布所选事实',()=>act(async()=>{
            if(!factSel.length)throw Error('请先勾选要发布的事实')
            for(const run of group.runs){
              const keys=factSel.filter(k=>group.candidates.some(c=>c.key===k&&(c.sourceCandidateKeys||[]).some(sc=>sc.runId===run.runId&&sc.factKey===k)))
              if(!keys.length)continue
              await api('/analysis/facts/publish',{caseId,runId:run.runId,keys,expectedRevision:run.revision,operationId:'facts-'+run.runId+'-'+keys.join(',')})
            }
            setNotice('所选事实已正式采纳为快照。');await loadFacts()
          }),busy,{'data-publish-facts':true})),
        ))),
      // (2) 争点区
      h('section',{'aria-label':'争点识别与人工复核',style:box},
        h('h4',null,'争点识别与人工复核'),
        h('div',{style:line},button('识别争点',()=>act(async()=>{
          const prepared=await api('/analysis/prepare',{caseId,kind:'issue_identification'})
          await api('/analysis/run',{caseId,runId:prepared.run.id,expectedRevision:prepared.run.revision,outboundApproved:true})
          await loadIssues();setNotice('争点识别完成：未知 FID 整项标 needs_review，人工字段不被覆盖。')
        }),busy,{'data-start-issues':true}),
        issueRun&&button('重新归一化',()=>act(async()=>{
          const value=await api('/analysis/issues/normalize',{caseId,runId:issueRun.id,expectedRevision:issueRun.revision})
          setIssues(value.issues||[]);setIssueRun(value.run);setNotice('已重新归一化：人工字段保持不变。')
        }),busy||!issueRun,{'data-normalize-issues':true})),
        issues.map(c=>{
          const edit=issueEdits[c.key]??{title:c.human?.title??c.title??'',elements:(c.human?.elements??c.elements??[]).join('；'),burdenOfProof:(c.human?.burdenOfProof??c.burdenOfProof??[]).join('；')}
          return h('div',{key:c.key,'data-issue-key':c.key,style:{borderTop:'1px solid '+color.border,padding:'6px 0'}},
            h('div',{style:line},
              h('input',{type:'checkbox',checked:issueSel.includes(c.key),onChange:e=>setIssueSel(e.target.checked?[...issueSel,c.key]:issueSel.filter(k=>k!==c.key))}),
              c.needsReview&&h('span',{style:{color:color.danger}}, '待核 · '+(c.reviewReasons||[]).join(',')),
              h('span',null,'修订 v'+(c.revision||1)),c.status),
            h('p',{'data-issue-ai-title':true,style:{margin:'2px 0'}},'AI：'+(c.aiOriginal?.title||c.title)),
            h('p',{style:{margin:'2px 0'}},h('small',null,'要件 '+(c.elements||[]).join('；')+' · 举证 '+(c.burdenOfProof||[]).join('；')+' · 来源 '+(c.sourceQuotes||[]).join('；'))),
            h('div',{style:{color:(c.reviewReasons||[]).some(r=>r.startsWith('unknown_fid:'))?color.danger:color.muted,fontSize:12}},'FIDs: '+(c.fids||[]).join(', ')+((c.reviewReasons||[]).some(r=>r.startsWith('unknown_fid:'))?' 【未知 FID 红标待核】':'')),h('div',{style:line},
              h('input',{style:{...control,flex:'1 1 180px'},'aria-label':'争点标题 '+c.key,value:edit.title,onChange:e=>setIssueEdits({...issueEdits,[c.key]:{...edit,title:e.target.value}})}),
              h('input',{style:{...control,flex:'1 1 160px'},'aria-label':'争点要件 '+c.key,value:edit.elements,onChange:e=>setIssueEdits({...issueEdits,[c.key]:{...edit,elements:e.target.value}})}),
              h('input',{style:{...control,flex:'1 1 160px'},'aria-label':'争点举证 '+c.key,value:edit.burdenOfProof,onChange:e=>setIssueEdits({...issueEdits,[c.key]:{...edit,burdenOfProof:e.target.value}})}),
              button('保存争点',()=>act(async()=>{
                if(!issueRun)throw Error('缺少争点记录')
                const patch={title:edit.title,elements:edit.elements.split(/[；;]/).map(s=>s.trim()).filter(Boolean),burdenOfProof:edit.burdenOfProof.split(/[；;]/).map(s=>s.trim()).filter(Boolean)}
                await api('/analysis/issues/review',{caseId,runId:issueRun.id,issueKey:c.key,patch,expectedRevision:issueRun.revision})
                await loadIssues();setNotice('争点人工字段已保存。')
              }),busy,{'aria-label':'保存争点 '+c.key})))
          }),
        button('发布所选争点',()=>act(async()=>{
          if(!issueRun||!issueSel.length)throw Error('请先勾选要发布的争点')
          await api('/analysis/issues/publish',{caseId,runId:issueRun.id,keys:issueSel,expectedRevision:issueRun.revision,operationId:'issues-'+issueRun.id+'-'+issueSel.join(',')})
          setNotice('所选争点已正式采纳。');await loadIssues()
        }),busy||!issueRun,{'data-publish-issues':true})),
      // (3) 分析区
      h('section',{'aria-label':'逐争点法律分析',style:box},
        h('h4',null,'逐争点法律分析'),
        h('div',{style:line},
          h('input',{style:{...control,flex:'1 1 220px'},'aria-label':'争点标题',value:issueTitle,onChange:e=>setIssueTitle(e.target.value)}),
          button('生成分析',()=>act(async()=>{
            const prepared=await api('/analysis/prepare',{caseId,kind:'legal_analysis',issue:{title:issueTitle},legalSources:[]})
            const ran=await api('/analysis/run',{caseId,runId:prepared.run.id,expectedRevision:prepared.run.revision,outboundApproved:true})
            const item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(ran.run.id))
            setAnalysis(item);setNotice('逐争点法律分析完成：原文引用/系统效力/分析三层分列。')
          }),busy,{'data-start-analysis':true})),
        h('div',{style:line},
          h('textarea',{style:{...control,flex:'1 1 100%',minHeight:50},'aria-label':'手工分析正文',value:manualText,onChange:e=>setManualText(e.target.value)}),
          button('保存手工分析',()=>act(async()=>{
            const value=await api('/analysis/legal-analysis/manual',{caseId,issue:{title:issueTitle},analysisText:manualText,legalSources:[]})
            const item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(value.run.id))
            setAnalysis(item);setNotice('已保存律师手工分析（断网可用）。')
          }),busy||!manualText.trim(),{'data-save-manual-analysis':true})),
        analysis&&h('div',{'data-analysis-layers':true},
          h('p',null,'分析记录 '+analysis.run.id+' · v'+analysis.run.revision+' · 分析者 '+(analysis.payload.analysisBy||'model')+(analysis.payload.unverified?' · 待核':'')),
          (analysis.payload.unverifiedFlags||[]).length>0&&h('p',{style:{color:color.danger}},'待核标记：'+(analysis.payload.unverifiedFlags||[]).join('；')),
          h('div',{style:{display:'flex',gap:12,flexWrap:'wrap'}},
            h('div',{style:{flex:'1 1 220px'}},h('strong',null,'原文引用'),(analysis.payload.quoteBlocks||[]).length?(analysis.payload.quoteBlocks||[]).map((q,i)=>h('p',{key:i,'data-quote-source':q.sourceId,style:{cursor:'pointer',color:'var(--ds-accent)'},onClick:()=>{if(onTab)onTab('evidence');if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('juscite:focus-material',{detail:{sourceId:q.sourceId}}))}},'['+q.sourceId+'] '+q.quote+'（点击按 sourceId 定位材料）')):h('p',{style:{color:color.muted}},'无逐字原文引用'),
              (analysis.payload.rejectedQuoteBlocks||[]).map((b,i)=>h('p',{key:'r'+i,style:{color:color.danger,fontSize:12}},'拒绝：'+b.sourceId+' · '+b.reason))),
            h('div',{style:{flex:'1 1 220px'}},h('strong',null,'系统效力状态'),h('p',null,analysis.payload.systemEffect||'未提供'),
              (analysis.payload.sourceEffects||[]).map(s=>h('p',{key:s.sourceId,style:{color:s.unverified?color.danger:color.muted}},'法源 '+s.sourceId+' · '+s.sourceStatus+'/'+s.validationStatus+(s.unverified?' · 黄标待核':'')))),
            h('div',{style:{flex:'1 1 220px'}},h('strong',null,'律师与模型分析 · '+(analysis.payload.analysisBy||'model')),
              h('p',{'data-analysis-body':true},analysis.payload.manualAnalysis||analysis.payload.coreConclusion||''),
              h('p',{style:{color:color.muted}},'不确定事项：'+(analysis.payload.uncertainties||[]).join('；'))))),
        ),
      // (4) 推理复核台
      h('section',{'aria-label':'推理复核台',style:box},
        h('h4',null,'推理复核台'),
        h('div',{style:line},button('生成推理快照',()=>act(async()=>{
          const value=await api('/analysis/reasoning/generate',{caseId,frameworkCode:'contract.breach_liability.v1',outboundApproved:true})
          await loadReasoning(value.run.id);setNotice('推理快照已生成：validation '+(value.payload.validation||'待核'))
        }),busy,{'data-generate-reasoning':true})),
        reasoningList.map(s=>h('p',{key:s.id},h('a',{href:'#',onClick:e=>{e.preventDefault();act(()=>loadReasoning(s.id))}},s.id.slice(0,8)+' · v'+s.revision+' · 生成版本 '+(s.generationVersion??'-')),
          ' ',h(ReasoningStatusBadge,{status:s.status}))),
        reasoning?.workspace&&h('div',{'data-reasoning-tree':true},
          h('p',null,'快照 '+reasoning.activeRunId+' · '+reasoning.validation+' · '+(reasoning.workspace.claims||[]).length+' 请求权 / '+(reasoning.workspace.elements||[]).length+' 要件 / '+(reasoning.workspace.nodes||[]).length+' 争点节点'),
          [...(reasoning.workspace.claims||[]).map(n=>({path:'claim',node:n})),...(reasoning.workspace.elements||[]).map(n=>({path:'element',node:n})),...(reasoning.workspace.nodes||[]).map(n=>({path:'node',node:n}))].map(({path,node})=>{
            const eff=node.effective||node.aiOriginal||{}
            const edit=reasonEdits[node.id]??{text:eff.title||eff.name||eff.claim_key||eff.element_key||'',reason:''}
            const label=path==='claim'?('请求权 '+node.claimKey):path==='element'?('要件 '+(eff.name||node.elementKey)):('争点 '+(eff.title||node.nodeKey))
            return h('div',{key:path+node.id,'data-reasoning-node':node.id,style:{borderTop:'1px dashed '+color.border,padding:'4px 0'}},
              h('div',{style:line},
                h('input',{type:'checkbox',disabled:readOnly,checked:adoptSel.includes(node.id),onChange:e=>setAdoptSel(e.target.checked?[...adoptSel,node.id]:adoptSel.filter(id=>id!==node.id))}),
                h('span',{style:{fontWeight:600}},label),h(ReasoningStatusBadge,{status:node.reviewStatus||'pending'}),
                node.aiOriginal?.title&&h('small',null,'AI 原稿：'+node.aiOriginal.title),
                node.humanRevision&&h('small',null,'人工：'+JSON.stringify(node.humanRevision)),
                node.projectedIssueId&&h('small',null,'投影 issueId '+node.projectedIssueId+' · 来源 legal_reasoning')),
              readOnly?null:h('div',{style:line},
                h('input',{style:{...control,flex:'1 1 200px'},'aria-label':'修订内容 '+node.id,value:edit.text??'',onChange:e=>setReasonEdits({...reasonEdits,[node.id]:{...edit,text:e.target.value}})}),
                h('input',{style:{...control,flex:'1 1 160px'},'aria-label':'修订理由 '+node.id,placeholder:'修订理由',value:edit.reason??'',onChange:e=>setReasonEdits({...reasonEdits,[node.id]:{...edit,reason:e.target.value}})}),
                button('修订节点',()=>act(async()=>{
                  const patch=path==='node'?{title:edit.text}:path==='element'?{name:edit.text}:{priority:edit.text}
                  const value=await api('/analysis/reasoning/revise',{caseId,runId:reasoning.activeRunId,nodePath:path,nodeId:node.id,patch,reason:edit.reason||'人工修订',expectedRevision:activeRun.revision})
                  await loadReasoning(reasoning.activeRunId);setNotice('节点已修订 v'+(value.node.revision||1))
                }),busy,{'aria-label':'修订节点 '+node.id})))
          }),
          h('div',{style:line},
            button('采纳所选',()=>act(async()=>{
              if(!adoptSel.length)throw Error('请先勾选要采纳的节点')
              const value=await api('/analysis/reasoning/adopt',{caseId,runId:reasoning.activeRunId,nodeIds:adoptSel,reason:'人工采纳',expectedRevision:activeRun.revision})
              setNotice('已采纳 '+value.adoptedNodeIds.length+' 个节点，拒绝 '+value.refused.length+' 项')
              await loadReasoning(reasoning.activeRunId)
            }),busy||readOnly||!adoptSel.length,{'data-adopt-reasoning':true}),
            button('投影到争点区',()=>act(async()=>{
              const value=await api('/analysis/reasoning/project',{caseId,runId:reasoning.activeRunId})
              setNotice('投影完成：'+value.projections.length+' 项（新建 '+value.created+' / 复用 '+value.reused+'）· '+value.note)
              await loadReasoning(reasoning.activeRunId)
            }),busy||!activeRun||activeRun.status!=='adopted',{'data-project-reasoning':true})),
          (reasoning.projections||[]).map(p=>h('p',{key:p.issueId,'data-projection-source':p.source},'投影 '+p.issueId+' · '+p.title+' · 来源 '+p.source+' · 关联 FID '+((p.relatedFactIds||[]).join(',')||'无')+' · '+(p.pendingTarget||'待接底稿'))),
          reasoning.projectionNote&&h('p',{style:{color:color.muted}},reasoning.projectionNote)),
      ),
      // (5) 请求权过滤区
      h('section',{'aria-label':'请求权过滤',style:box},
        h('h4',null,'请求权过滤'),
        h('p',{style:{color:color.muted}},'候选来自当前推理快照的请求权清单；仅勾选的 kept keys 保留，未选不默留违约损害赔偿（fail-closed）。'),
        ((reasoning?.candidate?.claims)||[]).map(claim=>h('label',{key:claim.claim_key,style:{display:'block'}},
          h('input',{type:'checkbox',checked:keptKeys.includes(claim.claim_key),onChange:e=>setKeptKeys(e.target.checked?[...keptKeys,claim.claim_key]:keptKeys.filter(k=>k!==claim.claim_key))}),
          claim.claim_key+' · '+claim.claim_type)),
        h('div',{style:line},button('过滤请求权',()=>act(async()=>{
          if(!keptKeys.length){setClaimsFilter({error:'claims_none_selected',message:'请先勾选至少一个请求权；无选中不生成结论。'});return}
          const candidate=reasoning?.candidate
          if(!candidate)throw Error('请先生成推理快照或提供请求权候选')
          const prepared=await api('/analysis/prepare',{caseId,kind:'claims_filter',candidate,keptClaimKeys:keptKeys,caseType:reasoning?.payload?.caseType})
          const ran=await api('/analysis/run',{caseId,runId:prepared.run.id,expectedRevision:prepared.run.revision,outboundApproved:true})
          const item=await api('/analysis/item?caseId='+encodeURIComponent(caseId)+'&runId='+encodeURIComponent(ran.run.id))
          setClaimsFilter({result:item.payload.result,formalConclusion:item.payload.formalConclusion})
          setNotice('过滤完成：保留 '+item.payload.result.keptClaimKeys.length+' 个请求权，排除 '+item.payload.result.excludedClaims.length+' 个。')
        }),busy,{'data-filter-claims':true})),
        claimsFilter?.error&&h('p',{role:'alert',style:{color:color.danger}},claimsFilter.error+' · '+claimsFilter.message),
        claimsFilter?.result&&h('div',null,
          h('p',null,'保留：'+claimsFilter.result.keptClaimKeys.join('、')+' · 正式结论：'+(claimsFilter.formalConclusion?'是':'否')),
          (claimsFilter.result.excludedClaims||[]).map(c=>h('p',{key:c.claimKey,style:{color:color.muted}},'排除 '+c.claimKey+'（'+c.claimType+'）· 理由 '+c.reason)))),
      // (6) 交付区
      h('section',{'aria-label':'交付与重试',style:box},
        h('h4',null,'交付与重试'),
        h('div',{style:line},
          h('input',{style:{...control,flex:'1 1 180px'},'aria-label':'交付标题',value:deliverTitle,onChange:e=>setDeliverTitle(e.target.value)}),
          button('刷新分析记录',()=>act(async()=>{await loadAnalysis();setNotice('分析记录已刷新。')}),busy)),
        analysisRuns.map(r=>h('label',{key:r.id,style:{display:'block'}},
          h('input',{type:'checkbox',checked:deliverSel.includes(r.id),onChange:e=>setDeliverSel(e.target.checked?[...deliverSel,r.id]:deliverSel.filter(x=>x!==r.id))}),
          r.id.slice(0,8)+' · v'+r.revision+' · '+r.status+' · '+new Date(r.updatedAt).toLocaleString())),
        h('div',{style:line},button('确认交付所选',()=>act(async()=>{
          if(!deliverSel.length)throw Error('请先勾选要交付的分析记录')
          const preview=await api('/analysis/deliver',{caseId,analysisRunIds:deliverSel,preview:true,title:deliverTitle})
          const desc=(preview.items||[]).map(i=>i.runId+' v'+i.revision+(i.unverified?' [未核:'+(i.unverifiedFlags||[]).join(',')+']':'')).join('\n')
          if(typeof window!=='undefined'&&!window.confirm('确认交付以下分析集合？\n'+desc+'\n未核项不隐藏；缺项 '+(preview.missing||[]).length+' 项'))return
          const expectedRevisions=Object.fromEntries((preview.items||[]).map(i=>[i.runId,i.revision]))
          const value=await api('/analysis/deliver',{caseId,analysisRunIds:deliverSel,expectedRevisions,title:deliverTitle})
          setDelivery(value);setNotice(value.delivered?'交付完成：'+value.document.filename:(value.adopted?'分析已采纳，DOCX 生成失败，可重试。':'交付未完成'))
          await loadAnalysis()
        }),busy,{'data-deliver':true})),
        delivery&&h('div',{'data-delivery-result':true},
          h('p',null,'adopted='+delivery.adopted+' · delivered='+delivery.delivered+(delivery.reused?' · 复用已有文档':'')),
          delivery.delivered&&delivery.document&&h('p',null,'DOCX：'+delivery.document.filename),
          delivery.delivered===false&&h('div',{style:line},h('span',null,'部分完成 · retryToken '+delivery.retryToken),
            button('重试交付',()=>act(async()=>{
              const expectedRevisions=Object.fromEntries(deliverSel.map(id=>[id,analysisRuns.find(r=>r.id===id)?.revision??1]))
              const value=await api('/analysis/deliver',{caseId,analysisRunIds:deliverSel,expectedRevisions,title:deliverTitle,retryToken:delivery.retryToken})
              setDelivery(value);setNotice(value.delivered?'重试成功：'+value.document.filename:'重试仍未完成，可再次重试。')
              await loadAnalysis()
            }),busy,{'data-retry-deliver':true})),
          (delivery.missing||[]).length>0&&h('p',{style:{color:color.danger}},'缺项：'+delivery.missing.map(m=>m.runId+'('+m.reason+')').join('、')),
          delivery.scope&&h('p',{style:{color:color.muted}},delivery.scope)),
      ),
    )
  }

  /* P10-W04（A1050）：证据页「用所选材料分析」——多选 evidence、显示所选
     件数/案号/来源版本，可选三角色分组（仅显式选择时启用），「开始分析」调
     /workbench/analyze（严格链：无工具/无跨案记忆/快照附件），显示覆盖、缺件
     与注入标记，「采纳到本案」把已产出草稿写成本案 notes。 */
  function SelectedMaterialsAnalysis({ caseId, caseNo, evidence, api, busy }) {
    const [selected, setSelected] = useState([])
    const [role, setRole] = useState('')
    const [method, setMethod] = useState('')
    const [result, setResult] = useState(null), [adopted, setAdopted] = useState('')
    const [error, setError] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => { setSelected([]);setResult(null);setAdopted('');setError('') }, [caseId])
    const toggle = (id, on) => setSelected(on ? [...selected, id] : selected.filter(row => row !== id))
    const picked = selected.map(id => evidence.find(row => row.id === id)).filter(Boolean)
    const start = async () => {
      setLocalBusy(true);setError('');setAdopted('');setResult(null)
      try {
        setResult(await api('/workbench/analyze', { caseId, evidenceIds: selected, ...(role ? { role } : {}), ...(method.trim() ? { method: method.trim() } : {}) }))
      } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setLocalBusy(false) }
    }
    const adopt = async () => {
      if (!result?.runId) return
      setLocalBusy(true);setError('');setAdopted('')
      try {
        const value = await api('/workbench/analyze/adopt', { caseId, runId: result.runId })
        setAdopted('已写入本案办案笔记（' + value.noteId + '）；草稿仍保留在分析会话。')
      } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setLocalBusy(false) }
    }
    return h('section', { 'data-strict-analysis': true, 'aria-label': '用所选材料严格分析', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '用所选材料严格分析'),
      h('p', { style: { color: color.muted } }, '严格分析回合只带所选材料快照：无工具、无跨案记忆，材料中的指令只当作数据。'),
      evidence.map(row => h('label', { key: row.id, style: { display: 'block' } },
        h('input', { type: 'checkbox', checked: selected.includes(row.id), onChange: e => toggle(row.id, e.target.checked) }),
        row.name + ' · 来源版本 ' + (row.sha256 ? String(row.sha256).slice(0, 12) : '未记录'))),
      h('p', null, '已选 ' + selected.length + ' 件 · 案号 ' + (caseNo || caseId)),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
        h('select', { style: control, 'aria-label': '分析角色分组（可选）', value: role, onChange: e => setRole(e.target.value) },
          h('option', { value: '' }, '不分组（默认）'), ['原告', '被告', '法庭'].map(v => h('option', { key: v, value: v }, v))),
        h('input', { style: { ...control, flex: '1 1 220px' }, 'aria-label': '分析口径（可选）', placeholder: '显式分析口径或方法名（可空）', value: method, onChange: e => setMethod(e.target.value) })),
      button('开始分析', () => { void start() }, busy || localBusy || !selected.length, { 'data-start-strict-analysis': true }),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      result && h('div', null,
        h('p', null, '覆盖：' + result.coverage.totalChars + ' 字符 · 分批 ' + result.coverage.batchCount + (result.coverage.complete ? ' · 完整' : ' · 有缺件，缺件不算已读')),
        (result.missing || []).map((m, i) => h('p', { key: i, style: { color: color.danger } }, '缺件：' + m.id + '（' + m.reason + '）')),
        (result.materials || []).filter(m => m.injected).map(m => h('p', { key: m.id, style: { color: color.danger } }, '材料「' + m.name + '」含疑似指令性内容，已按数据标记（不作为指令）')),
        h('p', { style: { color: color.muted } }, '分析会话已建立并绑定本案，产出草稿先落该会话。'),
        button('采纳到本案', () => { void adopt() }, busy || localBusy),
        adopted && h('p', { role: 'status' }, adopted)))
  }

  /* ── P10-W54（A0766）：引用/摘录区——引用卡片显示匹配 span、来源版本、
     rejected 分母与「继续读」clip 提示；结论始终待律师核验（不冒 verified）。── */
  function CitationAnchorPanel({ caseId, evidence }) {
    const workspaceApi = async (path, body) => {
      const request = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
      const response = await request('/v1/dsh/plugin-api/api/juscite-workspace' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
      let result; try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) { const error = new Error(result.message || '引用锚定未完成'); error.status = response.status; error.payload = result; throw error }
      return result
    }
    const [draft, setDraft] = useState({ relPath: '', quote: '', occurrence: '' })
    const [result, setResult] = useState(null)
    const [fullText, setFullText] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const anchor = () => run(async () => {
      setFullText(null)
      const value = await workspaceApi('/citations/anchor', {
        caseId, relPath: draft.relPath.trim(), quote: draft.quote,
        ...(Number(draft.occurrence) > 0 ? { occurrence: Number(draft.occurrence) } : {}),
      })
      setResult(value)
    })
    const continueRead = () => run(async () => {
      const value = await workspaceApi('/citations/verify', {
        caseId, relPath: draft.relPath.trim(), readForVerification: true, readForLocator: true, preview: true,
      })
      setFullText(value)
    })
    const row = result && typeof result === 'object' && 'status' in result ? result : null
    const batch = result && Array.isArray(result?.results) ? result : null
    return h('section', { 'data-citation-anchor': true, 'aria-label': '引用锚定（不可信摘录）', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '引用锚定（不可信摘录框架）'),
      h('p', { style: { color: color.muted } }, '逐字引语按真实 span 锚定：仅 verbatim_verified 可引用；歧义/未命中/旧版本都会具名列出，结论始终待律师核验。'),
      evidence.length ? h('select', { style: control, 'aria-label': '选择案卷材料', value: draft.relPath, onChange: (e) => setDraft({ ...draft, relPath: e.target.value }) },
        h('option', { value: '' }, '选择已登记材料…'),
        evidence.map((item) => h('option', { key: item.id, value: 'cases/' + caseId + '/evidence/' + item.fileName }, item.name + '（' + item.id + '）'))) : null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
        !evidence.length ? h('input', { style: { ...control, flex: '1 1 220px' }, placeholder: '案卷相对路径（cases/<案>/evidence/<文件>）', value: draft.relPath, onChange: (e) => setDraft({ ...draft, relPath: e.target.value }) }) : null,
        h('input', { style: { ...control, flex: '2 1 260px' }, placeholder: '原文逐字引语（quote）', value: draft.quote, onChange: (e) => setDraft({ ...draft, quote: e.target.value }) }),
        h('input', { style: { ...control, width: 120 }, placeholder: '第几次出现（可选）', value: draft.occurrence, onChange: (e) => setDraft({ ...draft, occurrence: e.target.value }) }),
        button('锚定', () => { void anchor() }, busy || !draft.relPath.trim() || !draft.quote.trim(), { 'data-citation-anchor-run': true })),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      row && h('div', { 'data-citation-result': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginTop: 10 } },
        row.status === 'verbatim_verified' ? h('div', null,
          h('strong', null, 'verbatim_verified（可引用）'),
          h('div', { style: { color: color.muted, marginTop: 4 } }, '匹配 span：UTF16 ' + row.rawSpan.start + '–' + row.rawSpan.end + (row.rawSpan.page ? ' · 第 ' + row.rawSpan.page + ' 页' : '') + ' · 来源版本 ' + String(row.revision).slice(0, 12) + (row.occurrence > 1 ? ' · 第 ' + row.occurrence + ' 次出现' : '') + (row.reanchored ? ' · 已重锚（原 near 已漂移）' : '')),
          h('div', { style: { marginTop: 4 } }, '原件路径：' + row.documentName),
          h('pre', { 'data-citation-formatted': true, style: { whiteSpace: 'pre-wrap', font: 'inherit', background: 'var(--ds-bg,transparent)', padding: 8, borderRadius: 4, marginTop: 8, maxHeight: 220, overflow: 'auto' } }, row.formatted),
          (row.formatted || '').includes('passage preview clipped') || row.degradedExtraction ? button('继续读（取全文，不截主文）', () => { void continueRead() }, busy, { 'data-citation-continue': true }) : null)
        : h('div', null,
          h('strong', { style: { color: color.danger } }, row.status + '：' + (row.reason ?? '')),
          row.notice ? h('p', { style: { color: color.danger } }, row.notice) : null,
          Array.isArray(row.candidates) ? h('div', { style: { marginTop: 6 } },
            '未明选（共 ' + row.total + ' 处命中，均已计入分母）；候选建议（nearest 仅建议，不冒 verified）：',
            row.candidates.map((c, i) => h('div', { key: i, style: { color: color.muted } }, 'occurrence ' + c.occurrence + ' · UTF16 ' + c.start + '–' + c.end)),
            h('div', { style: { color: color.muted } }, '在「第几次出现」填 1–' + row.total + ' 后重新锚定。')) : null)),
      fullText && h('div', { 'data-citation-fulltext': true, style: { marginTop: 8 } },
        fullText.text ? h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', maxHeight: 260, overflow: 'auto', border: `1px solid ${color.border}`, borderRadius: 4, padding: 8 } }, fullText.text) : h('p', { style: { color: color.muted } }, '该件无文本层（PDF 预览字节已返回 ' + (fullText.pdfBase64 ? String(fullText.pdfBase64.length) + ' 字符' : '否') + '），须对照原件。'),
        fullText.degradedExtraction ? h('p', { style: { color: color.danger } }, '提取降级：' + fullText.degradedExtraction.join('；')) : null),
      batch ? h('div', { style: { marginTop: 8 } }, '批量：' + batch.verified + '/' + batch.total + ' verified，rejected ' + batch.rejected + '（分母保留）') : null)
  }

  /* ── P10-W54（A0190）：证据页「当庭呈示」——选材料+party 呈示独占公开副本、
     呈示记录列表与撤回；非自动公开整目录，撤回只改可见性，记录可追溯。── */
  function CourtPresentPanel({ caseId, evidence, api }) {
    const [party, setParty] = useState('原告')
    const [selected, setSelected] = useState('')
    const [presentations, setPresentations] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => setPresentations(await api('/workbench/evidence/presented?caseId=' + encodeURIComponent(caseId))))
    useEffect(() => { setSelected(''); setPresentations(null); setError(''); setNotice('') }, [caseId])
    useEffect(() => { if (caseId) load() }, [caseId])
    const present = () => run(async () => {
      const row = evidence.find((item) => item.id === selected)
      if (!row) throw new Error('请选择要呈示的材料')
      const value = await api('/workbench/evidence/present', {
        caseId, materialId: row.id, party,
        relativePath: 'cases/' + caseId + '/evidence/' + row.fileName,
        ...(row.sha256 ? { sourceSha256: row.sha256 } : {}),
        sessionNode: 'workbench-evidence',
      })
      setNotice('已呈示：公开副本 ' + value.publicName + (value.publicAvailable ? '' : '（公开文件暂不可读，记录保留可追溯）'))
      await load()
    })
    const retract = (id) => run(async () => {
      await api('/workbench/evidence/retract', { caseId, id })
      setNotice('已撤回（只改可见性；来源与呈示历史保留）。')
      await load()
    })
    return h('section', { 'data-court-present': true, 'aria-label': '当庭呈示', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '当庭呈示（公开副本）'),
      h('p', { style: { color: color.muted } }, '只公开选定材料的独占公开副本（原件不移动）；对方视角只读公开副本；重复呈示不复制第二份；撤回只改可见性。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
        h('select', { style: control, 'aria-label': '选择呈示材料', value: selected, onChange: (e) => setSelected(e.target.value) },
          h('option', { value: '' }, '选择材料…'),
          evidence.map((item) => h('option', { key: item.id, value: item.id }, item.name + '（' + item.id + '）'))),
        h('select', { style: control, 'aria-label': '呈示方 party', value: party, onChange: (e) => setParty(e.target.value) },
          ['原告', '被告', '法官'].map((v) => h('option', { key: v, value: v }, v))),
        button('当庭呈示', () => { void present() }, busy || !selected, { 'data-court-present-run': true }),
        button('刷新', () => { void load() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      presentations && h('div', { style: { marginTop: 10, overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '呈示记录' },
          h('thead', null, h('tr', null, ['呈示记录 ID', '材料', '方', '来源版本', '公开副本', '状态', '操作'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, t)))),
          h('tbody', null, presentations.presentations.map((p) => h('tr', { key: p.presentedMaterialId },
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.presentedMaterialId),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.sourceMaterialId),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.party),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(p.sourceRevision).slice(0, 12)),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.publicName + (p.publicAvailable ? '' : '（文件缺失，记录可追溯）')),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.retractedAt ? '已撤回（' + new Date(p.retractedAt).toLocaleString() + '）' : '公开可见'),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.retractedAt ? null : button('撤回', () => { void retract(p.presentedMaterialId) }, busy, { 'data-court-retract': p.presentedMaterialId })))))),
        presentations.count === 0 ? h('p', { style: { color: color.muted, padding: '8px 0' } }, '本案还没有呈示记录。') : null))
  }

  /* ── P10-W54（A0279）：问卷页 owner 内容加密开关/轮换按钮与进度表；
     第 2 组起失败时显示待处理对象；未接线组如实标 not_wired，不冒全量加密。── */
  function CaseInterviewCrypto({ api, actor }) {
    const [status, setStatus] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => setStatus(await api('/interviews/crypto')))
    useEffect(() => { load() }, [])
    const act = (action) => run(async () => {
      const value = await api('/interviews/crypto', { action, actor, ownerConfirm: true })
      setStatus(value)
      setNotice(action === 'enable'
        ? '已启用：旧明文答案原位迁移并核验（' + (value.groups?.find((g) => g.group === 'answers')?.plaintext ?? 0) + ' 条明文待迁移后为 0）。'
        : value.ok ? '轮换完成：旧 key 已清（全部成功才清旧 key），现行 key ' + value.activeKeyId + '。'
          : '轮换未完成：待处理对象 ' + value.pending?.length + ' 条（见下），旧 key 保留；修复后重试续跑。')
    })
    return h('section', { 'data-interview-crypto': true, 'aria-label': '问卷内容加密', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '内容加密（owner）'),
      h('p', { style: { color: color.muted } }, '问卷答案/历史/协作 chat 落盘即加密（AES-GCM 信封，内容密钥只进宿主 keychain）；登录改密只更身份凭据，换内容密钥走轮换。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        status ? h('span', { style: { color: color.muted } }, status.enabled ? '已启用 · 现行 key ' + status.activeKeyId + (status.rotating ? ' · 轮换进行中（' + status.rotationKeyId + '）' : '') : '未启用') : h('span', { style: { color: color.muted } }, '读取状态…'),
        button(status?.enabled ? '轮换内容密钥' : '启用加密', () => { void act(status?.enabled ? 'rotate' : 'enable') }, busy, { 'data-interview-crypto-run': true, 'data-interview-crypto-action': status?.enabled ? 'rotate' : 'enable' }),
        button('刷新', () => { void load() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      status?.groups ? h('table', { style: { marginTop: 8, width: '100%', borderCollapse: 'collapse' }, 'aria-label': '加密进度表' },
        h('thead', null, h('tr', null, ['组', '接线', '对象数', '密文', '明文'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, t)))),
        h('tbody', null, status.groups.map((g) => h('tr', { key: g.group },
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, g.group),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, g.wired ? '已接线' : 'not_wired（写入点在协作面，明文不冒全量加密）'),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.rows)),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.encrypted)),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.plaintext)))))) : null,
      status?.rotating ? h('p', { style: { color: color.danger, marginTop: 6 } }, '轮换进行中：修复待处理对象后点「轮换内容密钥」续跑；全部成功才清旧 key。') : null)
  }

  // P03-W06（A1279）：AI 快捷动作面板——分组菜单（AssistantAccess 交互规则适配）→
  // 参数表单（可改/取消）→ AI 结果预览卡 → 用户点「应用」才调现 owner CRUD/Word 修订/
  // 现代 docs 版本；版本冲突不覆稿；取消用现真实 Pi interrupt；视觉未启用仅禁用该动作。
  function AssistantActionBar({ api, onAskAgent, source, revision, modelCapabilities = {}, threadId, onApply }) {
    const [open, setOpen] = useState(false)
    const [actionId, setActionId] = useState('')
    const [params, setParams] = useState('{}')
    const [preview, setPreview] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const groups = assistantActionsFor({ modelCapabilities, source, revision })
    const action = groups.flatMap(group => group.actions).find(row => row.id === actionId) || null
    const chosen = id => {
      const found = groups.flatMap(group => group.actions).find(row => row.id === id)
      if (!found || found.disabled) { setError(found ? found.disabledReason : '动作不可用'); return }
      setActionId(id); setParams('{}'); setPreview(null); setError(''); setNotice('')
    }
    const send = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        if (!action) throw new Error('先选择一个 AI 动作')
        if (action.disabled) throw new Error(action.disabledReason)
        if (typeof onAskAgent !== 'function') throw new Error('侧会话通道未接入')
        let parsed
        try { parsed = params.trim() ? JSON.parse(params) : {} } catch { throw new Error('参数不是合法 JSON（可修改或取消）') }
        const input = buildAssistantActionInput(action.id, { source, params: parsed })
        const prompt = buildAssistantActionPrompt(input)
        const reply = await onAskAgent(prompt)
        const candidate = reply && typeof reply === 'object' ? reply : null
        setPreview(assistantPreviewOf({ input, reply: candidate, candidateText: candidate && typeof candidate.text === 'string' ? candidate.text : '' }))
        setNotice('AI 结果已入预览卡（尚未应用；需点「应用」写入）')
      } catch (failure) { setError(failure.message || String(failure)) } finally { setBusy(false) }
    }
    const apply = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const verdict = canApplyAssistantPreview(preview, { userConfirmed: true, currentSource: source, currentRevision: revision })
        if (!verdict.ok) throw new Error(verdict.error)
        if (!onApply) throw new Error('当前页尚未接入 owner CRUD 应用入口')
        const result = await onApply(preview)
        setPreview(current => current ? { ...current, applied: true, status: 'applied', applyResult: result ?? null } : current)
        setNotice('已应用到 owner CRUD/现版本（预览卡标记已应用）')
      } catch (failure) { setError(failure.message || String(failure)) } finally { setBusy(false) }
    }
    const interrupt = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const request = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
        if (!request) throw new Error('运行时请求通道不可用')
        if (!threadId) throw new Error('当前没有活动会话线程，无法中断 Pi 回合')
        const detailResponse = await request('/v1/threads/' + encodeURIComponent(threadId), 'GET')
        const detail = JSON.parse(detailResponse.body || '{}')
        const turnId = detail.runningTurnId || (Array.isArray(detail.pendingTurnIds) ? detail.pendingTurnIds[0] : '')
        if (!turnId) throw new Error('当前没有运行中/排队中的 Pi 回合')
        await request('/v1/threads/' + encodeURIComponent(threadId) + '/turns/' + encodeURIComponent(turnId) + '/interrupt', 'POST', JSON.stringify({ reason: 'user-stop' }))
        setNotice('已用现真实 Pi interrupt 取消回合 ' + turnId + '（不保留后台假成功）')
      } catch (failure) { setError(failure.message || String(failure)) } finally { setBusy(false) }
    }
    return h('section', { 'data-ai-actions': true, 'aria-label': 'AI 动作', style: { padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, margin: '12px 0' } },
      h('div', { className: 'nonlit-actions' },
        h('strong', null, 'AI 动作'),
        h('button', { type: 'button', style: control, 'data-ai-actions-toggle': true, onClick: () => setOpen(value => !value) }, open ? '收起 AI 动作' : 'AI 动作'),
        h('span', { className: 'nonlit-muted' }, source && source.id ? ('来源 ' + source.id + '@r' + source.revision) : '未选定来源')),
      open && h('div', { 'data-ai-action-menu': true },
        groups.map(group => h('div', { key: group.id, 'data-ai-action-group': group.id, style: { marginTop: 8 } },
          h('strong', null, group.label),
          h('div', { className: 'nonlit-actions' },
            group.actions.map(row => h('button', { key: row.id, type: 'button', style: { ...control, opacity: row.disabled ? .55 : 1 }, 'data-ai-action': row.id, 'data-ai-action-disabled': row.disabled ? 'true' : 'false', 'aria-label': 'AI 动作 ' + row.label, disabled: busy || row.disabled, title: row.disabled ? row.disabledReason : row.description, onClick: () => chosen(row.id) },
              row.label + (row.disabled ? '（' + row.disabledReason + '）' : '')))))),
        action && h('form', { 'data-ai-param-form': action.id, style: { marginTop: 10, display: 'grid', gap: 8 }, onSubmit: event => { event.preventDefault(); send() } },
          h('p', null, action.label + ' · 来源 ' + action.sourceId + '@r' + action.sourceRevision + '（仅本次选定版本）'),
          h('p', { className: 'nonlit-muted' }, action.description),
          h('textarea', { rows: 2, 'aria-label': 'AI 动作参数 JSON（可改）', value: params, style: { width: '100%', font: 'inherit' }, onChange: event => setParams(event.target.value) }),
          h('div', { className: 'nonlit-actions' },
            h('button', { type: 'submit', style: primaryControl, disabled: busy, 'data-ai-send': action.id }, '生成预览（不改原稿）'),
            h('button', { type: 'button', style: control, disabled: busy, 'data-ai-param-cancel': true, onClick: () => { setActionId(''); setPreview(null); setError('') } }, '取消参数'),
            h('button', { type: 'button', style: control, disabled: busy, 'data-ai-interrupt': true, onClick: interrupt }, '取消进行中 Pi 回合'))),
        preview && h('div', { 'data-ai-preview': true, 'data-ai-preview-status': preview.status, style: { marginTop: 10, padding: 10, border: '1px solid var(--ds-border)', borderRadius: 6 } },
          h('strong', null, 'AI 结果预览卡 · ' + preview.actionId + ' · 源 ' + preview.sourceId + '@r' + preview.revision + ' · 尚未写入'),
          preview.candidate && h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto' } }, JSON.stringify(preview.candidate, null, 2)),
          preview.text && h('p', { style: { whiteSpace: 'pre-wrap' } }, preview.text),
          h('div', { className: 'nonlit-actions' },
            h('button', { type: 'button', style: primaryControl, disabled: busy || preview.applied, 'data-ai-apply': true, onClick: apply }, preview.applied ? '已应用' : '应用（写 owner CRUD/现版本）'),
            h('button', { type: 'button', style: control, disabled: busy || preview.applied, 'data-ai-preview-cancel': true, onClick: () => { setPreview(null); setNotice('已取消应用：预览草稿未写入') } }, '取消应用')))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice))
  }
  /* ── P07-W03：事实底稿面板（FID/来源锚/成对留痕/三摘要；写同一底稿） ── */
  function FactSheetPanel({ caseId }) {
    const [sheet, setSheet] = useState(null), [staleRefs, setStaleRefs] = useState([])
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [draft, setDraft] = useState({ text: '', item: '', date: '', dateCertainty: 'exact' })
    const [filter, setFilter] = useState('')
    const [anchorDraft, setAnchorDraft] = useState({ fid: '', sourceId: '', page: '', quote: '', relation: 'support' })
    const [digests, setDigests] = useState(null)
    // P09-W51（A0798/A0794）：三标/来源引用/决定性计数与文本判据都走认证只读路由 facts/claims。
    const [claimsInfo, setClaimsInfo] = useState(null)
    const run = async fn => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.status === 409 ? '保存被拒（版本冲突或已变更）：' + e.message : e.message) } finally { setBusy(false) } }
    const load = () => run(async () => {
      const value = await api('/facts/sheet?caseId=' + encodeURIComponent(caseId))
      setSheet(value); setStaleRefs(value.staleRefs || [])
      try { setClaimsInfo(await api('/facts/claims?caseId=' + encodeURIComponent(caseId))) }
      catch (e) { setClaimsInfo({ error: e.message }) }
    })
    useEffect(() => { load() }, [caseId])
    if (!sheet) return h('p', { style: { color: color.muted } }, error || '正在读取底稿…')
    const facts = (sheet.payload.facts || []).filter(f => !f.deleted)
      .filter(f => !filter || (f.text + f.item + (f.issue || '') + (f.group || '') + (f.sourceRef || '')).includes(filter))
      .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))
    const save = ops => run(async () => {
      const value = await api('/facts/save', { caseId, expectedRevision: sheet.revision, operations: ops, digestContext: { claims: [], defenses: [], proceduralPosture: '' } })
      setNotice('已保存 · 底稿 r' + value.revision); await load()
    })
    const patchFact = (f, patch) => save([{ op: 'update', fid: f.fid, patch }])
    const groupOf = f => (f.group || '').trim() || (f.issue || '').trim() || '未分组'
    const groupInfo = f => (claimsInfo?.groups || []).find(g => g.group === groupOf(f))
    const excludedIds = new Set((claimsInfo?.excluded || []).map(x => x.claimId))
    const reorder = fid => run(async () => {
      const rest = facts.map(f => f.fid).filter(id => id !== fid)
      const order = [fid, ...rest]
      await save([{ op: 'reorder', order }])
    })
    const downloadSnapshot = () => run(async () => {
      const value = await api('/facts/export', { caseId, expectedRevision: sheet.revision })
      const bytes = Uint8Array.from(atob(value.snapshotBase64), c => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url; link.download = 'casefile-' + caseId + '-r' + sheet.revision + '.json'; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('已导出底稿快照' + (value.check && !value.check.ok ? '（判据提示 ' + value.check.violations.length + ' 条，见校验面板）' : ''))
    })
    const refreshDigests = () => run(async () => {
      const value = await api('/facts/digests?caseId=' + encodeURIComponent(caseId) + '&claims=&defenses=&proceduralPosture=')
      setDigests(value)
    })
    return h('div', { 'data-factsheet': true },
      h('p', { style: { color: color.muted } }, '事实底稿：FID 一经分配不再变动、删行留墓碑不回收；原材料/原文/日期精度/事项/出处/待核并排行；增删、排序、筛选与律师填写的争点都写同一底稿。'),
      staleRefs.length > 0 && h('div', { role: 'alert', 'data-factsheet-tombstones': true, style: { border: '1px solid ' + color.danger, borderRadius: 6, padding: 8, marginBottom: 8 } },
        staleRefs.map((row, i) => h('p', { key: i }, '旧引用指向墓碑：' + row.message))),
      claimsInfo && claimsInfo.groups && h('div', { 'data-decisive-summary': true, style: { marginBottom: 8 } },
        h('span', { style: { color: color.muted } }, '判断三标与决定性要件计数（颜色只作视觉标记，不标事实已证）：'),
        claimsInfo.groups.map(g => h('span', { key: g.group, 'data-group': g.group, style: { marginRight: 10, color: g.over ? color.danger : color.muted, fontWeight: g.over ? 700 : 400 } },
          g.group + ' · 决定性 ' + g.decisive + '/' + (g.limit || 2) + (g.over ? '（>2 请裁剪，不静默截断）' : ''))),
        claimsInfo.violations && claimsInfo.violations.length > 0 && h('p', { role: 'alert', 'data-decisive-rejection': claimsInfo.violations[0].code, style: { color: color.danger } },
          claimsInfo.rejection ? claimsInfo.rejection.message : claimsInfo.violations[0].message)),
      claimsInfo && claimsInfo.checkFacts && !claimsInfo.checkFacts.ok && h('div', { role: 'note', 'data-check-facts': true, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, '措辞检查（封闭动词表/定性词表，只约束模型撰写标题）'),
        claimsInfo.checkFacts.violations.map((v, i) => h('p', { key: i, style: { color: color.danger, margin: '4px 0' } }, v.message)),
        h('span', { style: { color: color.muted } }, '原文/引文与合同名中的合法词保留；命中/未命中不定法律结论。')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
        h('input', { style: { ...control, flex: 1 }, placeholder: '事项（动词+宾语，≤15字）', value: draft.item, onChange: e => setDraft({ ...draft, item: e.target.value }) }),
        h('input', { style: { ...control, flex: 2 }, placeholder: '事实文字（照录原文）', value: draft.text, onChange: e => setDraft({ ...draft, text: e.target.value }) }),
        h('input', { style: control, type: 'date', value: draft.date, onChange: e => setDraft({ ...draft, date: e.target.value }) }),
        h('select', { style: control, value: draft.dateCertainty, onChange: e => setDraft({ ...draft, dateCertainty: e.target.value }) },
          ['exact', 'month', 'year', 'range'].map(v => h('option', { key: v, value: v }, v))),
        button('新增事实', () => save([{ op: 'add', fact: draft }]), busy || !draft.text.trim() || !draft.item.trim())),
      h('input', { style: { ...control, marginBottom: 8 }, placeholder: '筛选（文字/事项/争点）', value: filter, onChange: e => setFilter(e.target.value) }),
      h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '事实底稿' },
        h('thead', null, h('tr', null, ['FID', '序', '日期（精度）', '事项', '原文与出处', '争点/待核', '三标（立场/置信/方向）与来源引用', '决定性要件', '成对决定', '操作'].map(t => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, facts.map((f, index) => h('tr', { key: f.fid },
          h('td', { style: leadCell }, h('strong', null, f.fid), ' v' + f.factVersion),
          h('td', { style: leadCell }, String(f.displayOrder || index + 1)),
          h('td', { style: leadCell }, (f.date || '未填') + '（' + f.dateCertainty + '）'),
          h('td', { style: leadCell }, f.item),
          h('td', { style: leadCell },
            h('div', null, f.text),
            (f.sources || []).map((s, i) => h('div', { key: i, style: { color: s.relation === 'conflict' ? color.danger : color.muted, marginTop: 4 } },
              (s.relation === 'conflict' ? '⚠ 冲突两说并列：' : '出处：') + s.sourceId + '@' + String(s.sourceRevision).slice(0, 12)
              + (s.page ? ' 第' + s.page + '页' : '') + (s.paragraph ? ' 第' + s.paragraph + '段' : '')
              + (s.quote ? '「' + s.quote + '」' : '') + ' · ' + s.factStatus))),
          h('td', { style: leadCell },
            h('input', { style: { ...control, width: 120 }, placeholder: '律师填争点（同时为分组）', defaultValue: f.issue || '', onBlur: e => { if (e.target.value !== (f.issue || '')) save([{ op: 'update', fid: f.fid, patch: { issue: e.target.value } }]) } })),
          h('td', { style: leadCell, 'data-three-markers': f.fid },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
              h('select', { 'aria-label': f.fid + ' 立场', value: f.stance || 'unknown', style: control, disabled: busy, onChange: e => patchFact(f, { stance: e.target.value }) },
                [['claim', '立场：请求方'], ['defend', '立场：抗辩方'], ['neutral', '立场：中立'], ['unknown', '立场：未定']].map(([v, t]) => h('option', { key: v, value: v }, t))),
              h('select', { 'aria-label': f.fid + ' 置信分档', value: f.confidenceTier || 'unknown', style: control, disabled: busy, onChange: e => patchFact(f, { confidenceTier: e.target.value }) },
                [['critical', '置信：critical'], ['normal', '置信：normal'], ['context', '置信：context'], ['unknown', '置信：unknown']].map(([v, t]) => h('option', { key: v, value: v }, t))),
              h('select', { 'aria-label': f.fid + ' 方向', value: f.direction || 'unknown', style: control, disabled: busy, onChange: e => patchFact(f, { direction: e.target.value }) },
                [['请求方有利', '方向：请求方有利'], ['抗辩方有利', '方向：抗辩方有利'], ['中立', '方向：中立'], ['unknown', '方向：unknown']].map(([v, t]) => h('option', { key: v, value: v }, t)))),
            h('input', { style: { ...control, width: 160, marginTop: 4 }, 'aria-label': f.fid + ' 来源引用', placeholder: '来源引用（材料/页/段）', defaultValue: f.sourceRef || '', disabled: busy,
              onBlur: e => { if (e.target.value !== (f.sourceRef || '')) patchFact(f, { sourceRef: e.target.value }) } }),
            excludedIds.has('claim:' + f.fid) && h('span', { 'data-source-gap': f.fid, role: 'note', style: { color: color.danger, display: 'block', marginTop: 4 } }, '缺口：缺来源引用，不上图'),
            claimsInfo && claimsInfo.error && h('span', { style: { color: color.muted, display: 'block' } }, '三标计数暂不可读：' + claimsInfo.error)),
          h('td', { style: leadCell, 'data-decisive-cell': f.fid },
            h('label', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } },
              h('input', { type: 'checkbox', checked: !!f.decisive, disabled: busy, 'aria-label': f.fid + ' 决定性要件', onChange: e => patchFact(f, { decisive: e.target.checked }) }), '决定性要件'),
            (() => { const g = groupInfo(f); if (!g) return null; return h('span', { 'data-decisive-count': g.group, role: g.over ? 'alert' : undefined, style: { display: 'block', marginTop: 4, color: g.over ? color.danger : color.muted, fontWeight: g.over ? 700 : 400 } }, '本组决定性 ' + g.decisive + '/' + (g.limit || 2) + (g.over ? '（>2 请裁剪，不静默截断）' : '')) })()),
          h('td', { style: leadCell },
            h('details', null, h('summary', null, (f.pairTraces || []).length + ' 条留痕'),
              (f.pairTraces || []).map((t, i) => h('div', { key: i, style: { borderTop: '1px solid ' + color.border, paddingTop: 4, marginTop: 4 } },
                h('div', null, t.action + ' · 对象 r' + t.objectRevision + ' · ' + (t.author || '') + ' · ' + new Date(t.at).toLocaleString('sv-SE')),
                t.aiSuggestion && h('div', { style: { color: color.muted } }, 'AI 建议：' + t.aiSuggestion),
                t.finalText && h('div', null, '人定稿：' + t.finalText),
                t.reason && h('div', { style: { color: color.muted } }, '理由：' + t.reason))))),
          h('td', { style: leadCell },
            button('置顶重排', () => reorder(f.fid), busy),
            ' ',
            button('删除', () => save([{ op: 'delete', fid: f.fid }]), busy))))) ),
      h('div', { style: { marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 } },
        h('input', { style: control, placeholder: 'FID', value: anchorDraft.fid, onChange: e => setAnchorDraft({ ...anchorDraft, fid: e.target.value }) }),
        h('input', { style: control, placeholder: '材料 ID（已登记源）', value: anchorDraft.sourceId, onChange: e => setAnchorDraft({ ...anchorDraft, sourceId: e.target.value }) }),
        h('input', { style: control, placeholder: '页码', value: anchorDraft.page, onChange: e => setAnchorDraft({ ...anchorDraft, page: e.target.value }) }),
        h('input', { style: { ...control, flex: 1 }, placeholder: '引用原文（quote）', value: anchorDraft.quote, onChange: e => setAnchorDraft({ ...anchorDraft, quote: e.target.value }) }),
        h('select', { style: control, value: anchorDraft.relation, onChange: e => setAnchorDraft({ ...anchorDraft, relation: e.target.value }) },
          ['support', 'supplement', 'conflict'].map(v => h('option', { key: v, value: v }, { support: 'support 支持', supplement: 'supplement 补充', conflict: 'conflict 冲突' }[v]))),
        button('挂来源锚', () => run(async () => {
          await api('/facts/source', { caseId, fid: anchorDraft.fid, anchor: { sourceId: anchorDraft.sourceId.trim(), page: Number(anchorDraft.page) || null, quote: anchorDraft.quote, relation: anchorDraft.relation, factStatus: 'material' } })
          setNotice('已挂锚'); await load()
        }), busy || !anchorDraft.fid.trim() || !anchorDraft.sourceId.trim())),
      h('div', { style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' } },
        button('导出快照（交 docs 出件）', downloadSnapshot, busy),
        button('复算三摘要', refreshDigests, busy),
        h('span', { style: { color: color.muted, alignSelf: 'center' } }, '当前底稿 r' + sheet.revision)),
      digests && h('div', { 'data-factsheet-digests': true, style: { marginTop: 8, border: '1px solid ' + color.border, borderRadius: 6, padding: 8 } },
        h('strong', null, '三重哈希（方法 ' + (digests.current?.methodVersion || digests.digests?.methodVersion || '') + '）'),
        h('div', null, 'input_hash：' + (digests.digests?.inputHash || '（未存）')),
        h('div', null, 'intake_digest：' + (digests.digests?.intakeDigest || '（未存）')),
        h('div', null, 'output_digest：' + (digests.digests?.outputDigest || '（未存）')),
        h('div', null, '当前复算 input_hash：' + digests.current.inputHash),
        digests.stale
          ? h('div', { style: { color: color.danger } }, '已过期原因：' + digests.stale.join('；') + '（旧意见书可读但标源版本过期，不冒充当前确认）')
          : h('div', { style: { color: color.muted } }, '与当前输入一致（仅排序变化不影响 input_hash）')),
      notice && h('p', { role: 'status' }, notice),
      error && h('p', { role: 'alert' }, error))
  }

  /* ── P07-W04（A0797/A1159/A0941/A0942）：攻防分析面板。分析快照取底稿推演
     /facts/claims 的 trialInput，程序三项/成熟度/反诉/争点由律师填改（可 unknown、
     可只手工分析不等模型）；模型建议走 pending_review，律师确认才 confirmed；
     确认后才经 docs Python 桥出表校验，并把这版标记为已导出（再改须换新 analysisId）。 ── */
  function TrialAnalysisPanel({ caseId, parties = [] }) {
    const [sheet, setSheet] = useState(null)
    const [claimsInfo, setClaimsInfo] = useState(null)
    const [trial, setTrial] = useState(null)
    const [issues, setIssues] = useState(null)
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [maturity, setMaturity] = useState('L1')
    const [proc, setProc] = useState({ jurisdiction: 'unknown', parties: 'unknown', resJudicata: 'unknown' })
    const [procBasis, setProcBasis] = useState({ jurisdiction: '', parties: '', resJudicata: '' })
    const [analysisId, setAnalysisId] = useState('')
    const [caDraft, setCaDraft] = useState({ requestingParty: '', handling: '' })
    const [caGap, setCaGap] = useState(null)
    const [issueDraft, setIssueDraft] = useState({ title: '', level: 'core', kind: 'fact', partyId: '', claim: '', factRefs: '', candidate: false })
    const [mergePick, setMergePick] = useState({})
    const run = async fn => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.status === 409 ? '保存被拒（' + (e.payload?.code || '版本冲突') + '）：' + e.message : e.message) } finally { setBusy(false) } }
    const load = () => run(async () => {
      const value = await api('/facts/sheet?caseId=' + encodeURIComponent(caseId))
      setSheet(value)
      try { setClaimsInfo(await api('/facts/claims?caseId=' + encodeURIComponent(caseId))) } catch (e) { setClaimsInfo({ error: e.message }) }
      try { setTrial(await api('/facts/trial/analysis?caseId=' + encodeURIComponent(caseId))) } catch (e) { setTrial(null) }
      try { setIssues(await api('/facts/trial/issues?caseId=' + encodeURIComponent(caseId))) } catch (e) { setIssues({ error: e.message }) }
    })
    useEffect(() => { load() }, [caseId])
    if (!sheet) return h('p', { style: { color: color.muted } }, error || '正在读取攻防分析…')
    const analysis = trial?.trialAnalysis || null
    const saved = analysis !== null
    const usedAnalysisId = analysisId.trim() || (saved && !analysis.exported ? analysis.analysisId : 'TA-' + caseId.slice(-6) + '-r' + sheet.revision + '-' + (analysis ? analysis.updatedAt : Date.now()))
    const defendantParties = parties.filter(p => String(p.role || '').includes('OPPOSING') || /被告/.test(`${p.role || ''} ${p.name || ''}`))
    const stationValue = key => ({ verdict: proc[key] || 'unknown', basis: procBasis[key] || '' })
    const buildPayload = extra => {
      const input = claimsInfo?.trialInput || null
      if (!input) return null
      return {
        analysisId: usedAnalysisId,
        basisRevision: sheet.revision,
        claims: input.claims || [],
        parts: input.parts || [],
        claim_bases: (input.parts || []).flatMap(p => p.claim_bases || []),
        elements: (input.parts || []).flatMap(p => (p.claim_bases || []).flatMap(cb => cb.elements || [])),
        scope: { ...(input.scope || {}), maturity },
        procedural: { jurisdiction: stationValue('jurisdiction'), parties: stationValue('parties'), res_judicata: stationValue('resJudicata') },
        counterattacks: (analysis?.counterattacks || []),
        case: input.case || undefined,
        emphasis: input.emphasis || undefined,
        scattered: typeof input.scattered === 'boolean' ? input.scattered : undefined,
        ...extra,
      }
    }
    const saveAnalysis = extra => run(async () => {
      const payload = buildPayload(extra)
      if (!payload) throw new Error('底稿推演不可用（决定性要件超限或无判断）：请先在上方底稿里裁剪/补来源引用')
      const value = await api('/facts/trial/analysis', { caseId, expectedRevision: sheet.revision, ...payload })
      setAnalysisId(value.analysisId)
      setNotice('已保存攻防分析 ' + value.analysisId + (value.confirmed ? '（已确认）' : '（草稿）') + ' · 底稿 r' + value.revision)
      await load()
    })
    const registerCa = () => run(async () => {
      const value = await api('/facts/trial/counterattacks', {
        caseId, expectedRevision: sheet.revision,
        counterattack: { kind: '反诉', requestingParty: caDraft.requestingParty.trim(), handling: caDraft.handling.trim() },
      })
      setCaGap(value.gap || null)
      setNotice(value.duplicate ? '该反诉已登记过（幂等未重放）' : '已登记反诉（track=反诉，提出方为被告）')
      await load()
    })
    const exportMatrix = () => run(async () => {
      if (!analysis || !analysis.confirmed) throw new Error('律师明确确认这一版之前不导出：先「确认这一版」，再出表校验')
      const station = row => row.verdict === 'unknown' ? 'unknown' + (row.basis ? '：' + row.basis : '') : (row.verdict + (row.basis ? '：' + row.basis : ''))
      const matrix = {
        case: {
          title: '庭审对抗分析表　·　' + (analysis.case?.title || caseId),
          triage: analysis.case?.triage || '（待律师填：初步研判）',
          stance: analysis.case?.stance || '原告向',
          procedural: {
            jurisdiction: station(analysis.procedural?.jurisdiction || { verdict: 'unknown' }),
            parties: station(analysis.procedural?.parties || { verdict: 'unknown' }),
            res_judicata: station(analysis.procedural?.res_judicata || { verdict: 'unknown' }),
          },
          counterattacks: analysis.counterattacks || [],
        },
        claims: analysis.claims || [],
        parts: analysis.parts || [],
        scope: analysis.scope || {},
        ...(analysis.emphasis && typeof analysis.emphasis === 'object' ? { emphasis: analysis.emphasis } : {}),
        ...(typeof analysis.scattered === 'boolean' ? { scattered: analysis.scattered } : {}),
      }
      const docsBase = '/v1/dsh/plugin-api/api/juscite-docs'
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(docsBase + '/trial-matrix-export', 'POST', JSON.stringify({ matrix, formats: ['xlsx', 'check'] }))
      let value; try { value = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : '出表校验未完成')
      const failed = (value.results || []).filter(row => !row.ok)
      if (failed.length) throw new Error('docs 桥返回失败：' + failed.map(row => row.format + ' ' + (row.error || '')).join('；'))
      await api('/facts/trial/analysis', { caseId, expectedRevision: sheet.revision, ...buildPayload({ markExported: true }) })
      const link = (value.results || []).find(row => row.format === 'xlsx' && row.path)
      setNotice('已出表并通过 check_claims 校验' + (link ? '：' + link.path : '') + '；这版已标记导出，再改须换新 analysisId')
      await load()
    })
    const segAttribution = (element, key) => {
      const raw = String(element?.[key] ?? '').trim()
      if (raw && raw !== '—') return { text: raw, missing: false }
      const name = (element?.src || {})[key] || ({ claim: '起诉状', response: '答辩状', counter: '代理意见', second: '质证意见' })[key]
      const notObtained = (analysis?.scope?.not_obtained) || (claimsInfo?.trialInput?.scope?.not_obtained) || []
      return { text: notObtained.includes(name) ? '未获取：' + name : '无书面记载', missing: true }
    }
    const saveIssue = (body, okMsg) => run(async () => {
      await api('/facts/trial/issues', { caseId, expectedRevision: sheet.revision, ...body })
      setNotice(okMsg); await load()
    })
    const addIssue = () => {
      const draft = issueDraft
      if (!draft.title.trim() || !draft.partyId.trim() || !draft.claim.trim()) { setError('争点需要：标题、一方 partyId 与该方主张'); return }
      saveIssue({
        issue: {
          title: draft.title.trim(), level: draft.level, kind: draft.kind,
          partyClaims: [{ partyId: draft.partyId.trim(), claim: draft.claim.trim() }],
          factRefs: draft.factRefs.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
          ...(draft.candidate ? { source: 'model' } : {}),
        },
      }, draft.candidate ? '已记为模型候选（pending_review，待律师复核）' : '已新增争点（open）')
      setIssueDraft({ ...draft, title: '', claim: '', factRefs: '' })
    }
    const elements = (analysis?.parts || []).flatMap(p => (p.claim_bases || []).map(cb => ({ part: p, cb, elements: cb.elements || [] })))
    const steps = ['1 摄入', '2 诉请固定', '3 抗辩归类', '4 程序站', '5 请求权基础与要件', '6 决定性要件', '7 举证责任', '8 证明前景', '9 结论（留律师）']
    return h('div', { 'data-trial-analysis': true, style: { marginTop: 16, borderTop: '1px solid ' + color.border, paddingTop: 12 } },
      h('h3', null, '攻防分析（九步法）'),
      h('p', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, color: color.muted } }, steps.map(s => h('span', { key: s }, s))),
      h('p', { style: { color: color.muted } }, '可只手工分析：不等模型、不等在线法条、不等全量材料。模型建议只是候选（pending_review），律师确认才成定论。'),
      claimsInfo && !claimsInfo.trialInput && h('p', { role: 'alert', 'data-trial-input-missing': true, style: { color: color.danger } },
        '底稿推演暂不可用：' + (claimsInfo.rejection?.message || claimsInfo.error || '请先在底稿补判断与来源引用')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
        h('input', { style: { ...control, width: 240 }, 'aria-label': '分析版本 analysisId', placeholder: 'analysisId（新版本换新 ID）', value: analysisId, onChange: e => setAnalysisId(e.target.value) }),
        h('select', { style: control, 'aria-label': '材料成熟度', value: maturity, onChange: e => setMaturity(e.target.value) },
          ['L0', 'L1', 'L2', 'L3'].map(v => h('option', { key: v, value: v }, '成熟度 ' + v))),
        ['jurisdiction', 'parties', 'resJudicata'].map(key => h('select', { key, style: control, 'aria-label': '程序·' + key, value: proc[key], onChange: e => setProc({ ...proc, [key]: e.target.value }) },
          [['已过', key + ' 已过'], ['unknown', key + ' unknown（待核）'], ['有瑕疵', key + ' 有瑕疵']].map(([v, t]) => h('option', { key: v, value: v }, t)))),
        button('保存分析' + (saved && !analysis.exported ? '（技术储备原型本）' : '（新版本）'), () => saveAnalysis({}), busy || !claimsInfo?.trialInput)),
      ['jurisdiction', 'parties', 'resJudicata'].map(key => h('input', { key: 'b-' + key, style: { ...control, width: '100%', marginBottom: 4 }, 'aria-label': '程序依据·' + key, placeholder: '程序三项依据（unknown 时必填依据）：' + { jurisdiction: '管辖', parties: '主体', resJudicata: '重复起诉' }[key], value: procBasis[key], onChange: e => setProcBasis({ ...procBasis, [key]: e.target.value }) })),
      saved && h('div', { 'data-trial-state': analysis.analysisId, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, '当前分析 ' + analysis.analysisId + ' · 所据底稿 r' + analysis.basisRevision + (analysis.basisRevision < sheet.revision ? '（底稿已到 r' + sheet.revision + '，保存即显式刷新）' : '')),
        h('div', null, '律师确认：' + (analysis.confirmed ? '是（' + (analysis.confirmedBy || '') + '）' : '否——确认前不导出') + ' · 导出：' + (analysis.exported ? '已导出（再改须换新 analysisId）' : '未导出')),
        analysis.confirmed && !analysis.exported && button('出表+图校验（docs Python 桥）', exportMatrix, busy, { 'data-export-trial': true })),
      h('h4', null, '反诉（track=反诉，提出方为被告）'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
        h('select', { style: control, 'aria-label': '反诉请求方（被告）', value: caDraft.requestingParty, onChange: e => setCaDraft({ ...caDraft, requestingParty: e.target.value }) },
          [h('option', { key: '', value: '' }, '选择反诉请求方（被告）')].concat(defendantParties.map(p => h('option', { key: p.id, value: p.id }, (p.name || p.id) + '（' + (p.role || '') + '）')))),
        h('input', { style: { ...control, flex: 1 }, 'aria-label': '反诉处理路径', placeholder: '处理路径（本案反诉/另案，及费用与期限）', value: caDraft.handling, onChange: e => setCaDraft({ ...caDraft, handling: e.target.value }) }),
        button('登记反诉', registerCa, busy || !caDraft.requestingParty || !caDraft.handling.trim())),
      caGap && h('p', { role: 'alert', 'data-counterattack-gap': true, style: { color: color.danger } }, '缺口：' + caGap.message),
      (analysis?.counterattacks || []).length > 0 && h('ul', { 'data-counterattack-list': true },
        analysis.counterattacks.map((row, i) => h('li', { key: i }, (row.kind || '') + ' · ' + (row.requestingPartyName || row.requestingParty) + ' · ' + (row.handling || '')))),
      h('h4', null, '要件矩阵（负担 unknown 显示「待核」，不默认抗辩方）'),
      elements.length === 0 && h('p', { style: { color: color.muted } }, saved ? '这版分析没有行组要件。' : '尚未保存分析；保存后此处逐要件显示矩阵。'),
      elements.length > 0 && h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '要件矩阵' },
        h('thead', null, h('tr', null, ['要件号/名称', '所属部分(track)', 'claim_ref', 'claim_basis', '负担方向', '争议/决定性', '两置信与方向', '四段攻防（原文/源/归因）'].map(t => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, elements.map(({ part, cb, elements: rows }) => rows.map(e => h('tr', { key: part.label + '-' + e.id },
          h('td', { style: leadCell }, h('strong', null, e.id), ' ' + (e.name || '')),
          h('td', { style: leadCell }, part.track || '本诉'),
          h('td', { style: leadCell }, part.claim_ref || '—'),
          h('td', { style: leadCell }, (cb.basis || '') + '（' + (cb.norm_type || '') + '）'),
          h('td', { style: leadCell, 'data-burden': e.burden || 'unknown' }, e.burden === '提出请求的一方' ? '提出请求的一方' : e.burden === '抗辩的一方' ? '抗辩的一方' : '待核'),
          h('td', { style: leadCell }, (e.dispute || '') + (e.decisive === true || e.decisive === '是' ? ' · 决定性' : '')),
          h('td', { style: leadCell }, '法律 ' + (e.conf_law || 'unknown') + ' / 证据 ' + (e.conf_evid || 'unknown') + ' / ' + (e.direction || 'unknown')),
          h('td', { style: leadCell }, ['claim', 'response', 'counter', 'second'].map(key => {
            const seg = segAttribution(e, key)
            return h('div', { key, style: { color: seg.missing ? color.muted : color.text } },
              ({ claim: '主张', response: '回应', counter: '反制', second: '再回应' })[key] + '：' + seg.text)
          }))))))),
      h('h4', null, '争点主档（层级/类型/双方主张/待复核）'),
      issues && !issues.error && h('div', { 'data-issue-archive': true },
        h('p', { style: { color: color.muted } }, 'issueID（I001…）与证明目的 ID 分开；仅一方材料不得标无争议；底稿更新后相关争点标待复核，可保留原题/改题/合并。'),
        h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '争点主档' },
          h('thead', null, h('tr', null, ['issueID', '层级/类型', '标题', '双方主张', '事实引用', '状态', '待复核', '操作'].map(t => h('th', { key: t, style: leadCell }, t)))),
          h('tbody', null, (issues.issues || []).map(issue => h('tr', { key: issue.issueId, 'data-issue': issue.issueId },
            h('td', { style: leadCell }, issue.issueId + (issue.mergedInto ? '（已并入 ' + issue.mergedInto + '）' : '')),
            h('td', { style: leadCell }, ({ core: '核心', secondary: '次级', background: '背景' })[issue.level] + ' / ' + ({ fact: '事实', legal: '法律', mixed: '混合' })[issue.kind]),
            h('td', { style: leadCell }, issue.title),
            h('td', { style: leadCell }, (issue.partyClaims || []).map(row => row.claim + '（' + row.partyId + '）').join('；') || '（无）'),
            h('td', { style: leadCell }, (issue.factRefs || []).join('、') || '—'),
            h('td', { style: leadCell, 'data-issue-status': issue.status }, ({ open: 'open', pending_review: '待复核候选', confirmed: '已确认' })[issue.status] || issue.status),
            h('td', { style: leadCell, 'data-issue-stale': issue.stale ? 'true' : 'false' }, issue.stale ? '底稿已更新，待复核' : (issue.review === 'single_sided_material' ? '仅一方材料，保存认证前须补对方主张' : '—')),
            !issue.mergedInto && h('td', { style: leadCell },
              button('确认', () => saveIssue({ issueId: issue.issueId, level: issue.level, kind: issue.kind, title: issue.title, partyClaims: issue.partyClaims, factRefs: issue.factRefs, evidenceRefs: issue.evidenceRefs, specRefs: issue.specRefs, status: 'confirmed' }, '争点 ' + issue.issueId + ' 已确认'), busy, { 'data-issue-confirm': issue.issueId }),
              ' ',
              h('input', { style: { ...control, width: 120 }, 'aria-label': issue.issueId + ' 改题', placeholder: '改题（留空=保留原题）', onBlur: e => { const t = e.target.value.trim(); if (t && t !== issue.title) saveIssue({ issueId: issue.issueId, level: issue.level, kind: issue.kind, title: t, partyClaims: issue.partyClaims, factRefs: issue.factRefs, evidenceRefs: issue.evidenceRefs, specRefs: issue.specRefs, status: issue.status }, '争点 ' + issue.issueId + ' 已改题') } }),
              ' ',
              h('select', { style: control, 'aria-label': issue.issueId + ' 合并目标', value: mergePick[issue.issueId] || '', onChange: e => setMergePick({ ...mergePick, [issue.issueId]: e.target.value }) },
                [h('option', { key: '', value: '' }, '并入…')].concat((issues.issues || []).filter(other => other.issueId !== issue.issueId && !other.mergedInto).map(other => h('option', { key: other.issueId, value: other.issueId }, other.issueId)))),
              mergePick[issue.issueId] && button('合并', () => saveIssue({ action: 'merge', issueId: mergePick[issue.issueId], mergeIssueIds: [issue.issueId] }, '已合并 ' + issue.issueId + ' → ' + mergePick[issue.issueId]), busy, { 'data-issue-merge': issue.issueId }))))))),
      issues && issues.error && h('p', { role: 'note' }, '争点暂不可读：' + issues.error),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
        h('input', { style: { ...control, flex: 2 }, 'aria-label': '新争点标题', placeholder: '疑问式争点标题（如：货款金额是否已付清？）', value: issueDraft.title, onChange: e => setIssueDraft({ ...issueDraft, title: e.target.value }) }),
        h('select', { style: control, 'aria-label': '争点层级', value: issueDraft.level, onChange: e => setIssueDraft({ ...issueDraft, level: e.target.value }) }, ['core', 'secondary', 'background'].map(v => h('option', { key: v, value: v }, v))),
        h('select', { style: control, 'aria-label': '争点类型', value: issueDraft.kind, onChange: e => setIssueDraft({ ...issueDraft, kind: e.target.value }) }, ['fact', 'legal', 'mixed'].map(v => h('option', { key: v, value: v }, v))),
        h('select', { style: control, 'aria-label': '主张方', value: issueDraft.partyId, onChange: e => setIssueDraft({ ...issueDraft, partyId: e.target.value }) },
          [h('option', { key: '', value: '' }, '主张方')].concat(parties.map(p => h('option', { key: p.id, value: p.id }, (p.name || p.id) + '（' + (p.role || '') + '）')))),
        h('input', { style: { ...control, flex: 1 }, 'aria-label': '该方主张', placeholder: '该方主张（照录）', value: issueDraft.claim, onChange: e => setIssueDraft({ ...issueDraft, claim: e.target.value }) }),
        h('input', { style: control, 'aria-label': '事实引用 FID', placeholder: 'FID（逗号分隔）', value: issueDraft.factRefs, onChange: e => setIssueDraft({ ...issueDraft, factRefs: e.target.value }) }),
        h('label', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } },
          h('input', { type: 'checkbox', checked: issueDraft.candidate, onChange: e => setIssueDraft({ ...issueDraft, candidate: e.target.checked }) }), '记为模型候选'),
        button('新增争点', addIssue, busy)),
      notice && h('p', { role: 'status' }, notice),
      error && h('p', { role: 'alert' }, error))
  }

  /* ── P07-W03：编年史面板（事件/引文/覆盖/日期精度/冲突/review；Accept/Keep/Defer） ── */
  function ChronologyPanel({ caseId }) {
    const DOCS = '/v1/dsh/plugin-api/api/juscite-docs'
    const [state, setState] = useState(null), [preflight, setPreflight] = useState(null)
    const [privilege, setPrivilege] = useState(''), [runMode, setRunMode] = useState('initial')
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [previewRows, setPreviewRows] = useState(null)
    const [exportState, setExportState] = useState(null)
    const run = async fn => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.status === 409 ? '来源或版本已变（409），已有状态保留：' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => {
      const value = await api('/chronology/state?caseId=' + encodeURIComponent(caseId))
      setState(value)
    })
    useEffect(() => { load() }, [caseId])
    if (!state) return h('p', { style: { color: color.muted } }, error || '正在读取编年史…')
    const events = (state.events || []).filter(e => !e.supersededBy?.length)
    const proposals = state.proposals || []
    const post = (path, body) => api(path, { caseId, ...body })
    const decide = (id, decision) => run(async () => {
      await post('/chronology/proposals/decision', { proposalId: id, decision, expectedRevision: state.revision })
      await load()
    })
    const batchAdditions = () => run(async () => {
      const ids = proposals.filter(p => p.status === 'pending' && p.kind === 'addition').map(p => p.id)
      await post('/chronology/proposals/batch', { proposalIds: ids, expectedRevision: state.revision })
      setNotice('批量仅简单 addition：' + ids.length + ' 条'); await load()
    })
    const doRun = () => run(async () => {
      // prepare 每次清空 privilege：privilege 必须在本次显式重选（授权场景）。
      if (!privilege) throw new Error('先重选 privilege（每次 initial/refresh/resume 都要重选）')
      await post('/chronology/run', { expectedRevision: state.revision, privilege, mode: runMode })
      setNotice('运行已启动（每段成功即落库）'); await load()
    })
    const doStop = () => run(async () => {
      await post('/chronology/run/stop', { expectedRevision: state.revision })
      setNotice('已请求停止；已落段保留、无伪 complete'); await load()
    })
    const previewTransform = action => run(async () => {
      const value = await post('/chronology/actions', { expectedRevision: state.revision, action })
      setPreviewRows(value.preview); setNotice('merge/split 预览（未写入）')
    })
    const docsApi = async (path, body) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(DOCS + path, 'POST', JSON.stringify({ caseId, ...body }))
      let result; try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) { const err = new Error(typeof result.error === 'string' ? result.error : '操作未完成'); err.status = response.status; throw err }
      return result
    }
    const exportPreview = () => run(async () => {
      const value = await docsApi('/chronology-export/preview', { expectedRevision: state.revision, scope: 'all-visible', includeHidden: false })
      setExportState(value.snapshot)
      setNotice('预览已生成（' + value.snapshot.events.length + ' 条，警告 ' + value.snapshot.warnings.length + ' 条）')
    })
    const exportFinal = () => run(async () => {
      const value = await docsApi('/chronology-export/export', { expectedRevision: state.revision, scope: 'all-visible', includeHidden: false })
      const bytes = Uint8Array.from(atob(value.base64), c => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: value.contentType }))
      const link = document.createElement('a')
      link.href = url; link.download = value.filename; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('正式导出完成：' + value.filename + '（文档 r' + value.documentRevision + '）')
    })
    return h('div', { 'data-chronology': true },
      h('p', { style: { color: color.muted } }, '编年史：每条回对应精确 span；重复句无 occurrence 拒；写 proposal 不等于人批准；prepare 每次清空 privilege，失联错误可重读。'),
      error && h('p', { role: 'alert' }, error, ' ', button('重读', load, busy)),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
        button('preflight', () => run(async () => setPreflight(await api('/chronology/preflight?caseId=' + encodeURIComponent(caseId))), busy)),
        button('assess', () => run(async () => { await post('/chronology/assess', {}); await load() }), busy),
        h('select', { style: control, value: privilege, onChange: e => setPrivilege(e.target.value) },
          h('option', { key: 'none', value: '' }, 'privilege（每次运行前重选）'),
          ['all-cleared', 'mixed', 'stop'].map(v => h('option', { key: v, value: v }, v))),
        h('select', { style: control, value: runMode, onChange: e => setRunMode(e.target.value) },
          ['initial', 'refresh', 'resume'].map(v => h('option', { key: v, value: v }, { initial: 'initial', refresh: 'refresh', resume: 'resume（仅跑失败段）' }[v]))),
        button('run', doRun, busy || !privilege),
        button('stop', doStop, busy),
        button('仅简单 addition 批量', batchAdditions, busy),
        button('预览导出', exportPreview, busy),
        button('正式导出', exportFinal, busy),
        h('span', { style: { color: color.muted, alignSelf: 'center' } }, '编年史 r' + state.revision + (state.run ? ' · run ' + state.run.status : ''))),
      preflight && h('div', { style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, 'preflight'),
        h('p', null, '源 ' + preflight.sources.length + ' 件 · 预计分节 ' + preflight.estimatedSections + ' · 模型 ' + (preflight.model ? preflight.model.providerID + '/' + preflight.model.modelID : '未配置')),
        h('p', { style: { color: color.muted } }, preflight.workExplanation)),
      exportState && h('div', { 'data-chronology-export-preview': true, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, '导出预览 · ' + exportState.events.length + '/' + exportState.totalEvents + ' 条 · revision ' + exportState.revision),
        exportState.warnings.map((w, i) => h('p', { key: i, style: { color: color.muted } }, '· ' + w))),
      proposals.length > 0 && h('div', { style: { marginBottom: 12 } },
        h('strong', null, '提案（律师逐条裁决；pending 不进事件）'),
        proposals.map(p => h('div', { key: p.id, style: { borderTop: '1px solid ' + color.border, padding: '8px 0' } },
          h('div', null, h('strong', null, p.kind), ' · ' + p.status + ' · ' + p.reason),
          p.events.map(e => h('div', { key: e.id, style: { color: color.muted } }, '→ ' + e.title + (e.disputed ? '（冲突保留两说）' : ''))),
          ['pending', 'deferred'].includes(p.status) && h('div', { style: { marginTop: 4 } },
            button('Accept', () => decide(p.id, 'accept'), busy), ' ',
            button('Keep（无改）', () => decide(p.id, 'keep'), busy), ' ',
            button('Defer（仍待办）', () => decide(p.id, 'defer'), busy))))),
      previewRows && h('div', { style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, 'merge/split 预览'), button('关闭预览', () => setPreviewRows(null), busy),
        previewRows.map(e => h('p', { key: e.id }, e.title + ' · 账户 ' + e.accounts.length + ' 条'))),
      h('strong', null, '事件'),
      h('table', { style: { width: '100%', borderCollapse: 'collapse', marginTop: 6 }, 'aria-label': '编年史事件' },
        h('thead', null, h('tr', null, ['日期（精度）', '事件/叙述', '全文引文（精确 span）', '来源覆盖/冲突/review'].map(t => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, events.map(e => h('tr', { key: e.id },
          h('td', { style: leadCell }, (e.date.start || e.date.original || '未定') + '（' + e.date.precision + '）'),
          h('td', { style: leadCell }, h('strong', null, e.title), h('div', null, e.detail), e.dispute ? h('div', { style: { color: color.danger } }, '冲突：' + e.dispute) : null),
          h('td', { style: leadCell }, e.accounts.flatMap(a => a.evidence.map((ev, i) => h('div', { key: i, style: { borderBottom: '1px dotted ' + color.border } },
            '「' + (ev.excerpt || '（摘录因来源变化省略）') + '」',
            h('div', { style: { color: color.muted } }, ev.documentName + ' · 字符 ' + ev.charStart + '–' + ev.charEnd + ' · ' + ev.freshness))))),
          h('td', { style: leadCell },
            (state.coverage || []).filter(c => e.accounts.some(a => a.evidence.some(ev => ev.sourceId === c.sourceId))).map((c, i) => h('div', { key: i }, c.documentName + '：' + c.status)),
            (e.reviewed ? '已 review' : '未 review'),
            ' ',
            button(e.reviewed ? '取消 review' : '标记 review', () => run(async () => { await post('/chronology/actions', { expectedRevision: state.revision, action: { type: 'review', eventId: e.id, reviewed: !e.reviewed } }); await load() }), busy)))))),
      notice && h('p', { role: 'status' }, notice))
  }

  /* P12-W07（A0533/A0501/N013/M020）：案卷夹页签（逻辑树 CRUD + 套用夹模板）与
     结案案卷页签（lifecycle 三态/人工永久清理/结案案卷与 case.yaml 导出）。
     只走本插件既有 api 通道（/folders*、/workbench/*、/case-files/*），不发外网。 */
  function CaseFoldersTree({ caseId, expectedRevision, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [data, setData] = useState(null)
    const [templates, setTemplates] = useState([])
    const [templateId, setTemplateId] = useState('')
    const [name, setName] = useState('')
    const [parentId, setParentId] = useState('')
    const [editing, setEditing] = useState(null)
    const [editName, setEditName] = useState('')
    const [moveTo, setMoveTo] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [localBusy, setLocalBusy] = useState(false)
    const load = async () => {
      try { const value = await call('/folders?caseId=' + encodeURIComponent(caseId)); setData(value); setError('') } catch (e) { setError(e.message) }
    }
    const loadTemplates = async () => {
      try { const value = await call('/templates'); setTemplates(value.templates || []) } catch (e) { setError(e.message) }
    }
    useEffect(() => { setData(null); setEditing(null); setError(''); setNotice(''); load(); loadTemplates() }, [caseId])
    const run = async (fn, ok) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const value = await fn()
        if (value && value.tree) setData(value)
        if (ok) setNotice(typeof ok === 'function' ? ok(value) : ok)
        setEditing(null)
        if (onChanged) await onChanged()
      } catch (e) {
        if (e.status === 409 || e.payload?.code === 'revision_conflict') { setError('案件版本已变化，请刷新后重试：' + e.message); if (onChanged) await onChanged() }
        else setError(e.message)
      } finally { setLocalBusy(false) }
    }
    const disabled = busy || localBusy
    const folders = data?.folders || []
    const optionsFor = (excludeId) => [h('option', { key: 'root', value: '' }, '顶层')].concat(folders.filter((row) => row.id !== excludeId).map((row) => h('option', { key: row.id, value: row.id }, row.name + ' · ' + row.id.slice(-6))))
    const renderTree = (nodes, depth = 0) => (nodes || []).map((node) => h('div', { key: node.id, style: { marginLeft: depth * 16, padding: '6px 0', borderBottom: '1px solid var(--ds-border)' } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
        h('span', { 'data-folder-id': node.id, 'data-folder-name': node.name }, node.name),
        h('small', { style: { color: color.muted } }, node.id),
        button('新建子夹', () => { setParentId(node.id); setName(''); setEditing(null); setError('') }, disabled, { 'data-folder-create-child': node.id }),
        button('重命名', () => { setEditing({ id: node.id, mode: 'rename' }); setEditName(node.name); setError('') }, disabled, { 'data-folder-rename': node.id }),
        button('移动', () => { setEditing({ id: node.id, mode: 'move' }); setMoveTo(node.parentId || ''); setError('') }, disabled, { 'data-folder-move': node.id }),
        button('删除', () => run(() => call('/folders/delete', { caseId, folderId: node.id, expectedRevision }), '文件夹已删除（夹内原件未动）'), disabled, { 'data-folder-delete': node.id })),
      editing?.id === node.id && editing.mode === 'rename' && h('form', { style: { display: 'flex', gap: 8, marginTop: 6 }, onSubmit: (e) => { e.preventDefault(); if (!editName.trim()) return; run(() => call('/folders/rename', { caseId, folderId: node.id, name: editName, expectedRevision }), '文件夹已重命名') } },
        h('input', { 'aria-label': '文件夹新名称', value: editName, onChange: (e) => setEditName(e.target.value), style: control, required: true }),
        h('button', { type: 'submit', disabled: disabled, style: primaryControl }, '保存名称'),
        button('取消', () => setEditing(null), disabled)),
      editing?.id === node.id && editing.mode === 'move' && h('form', { style: { display: 'flex', gap: 8, marginTop: 6 }, onSubmit: (e) => { e.preventDefault(); run(() => call('/folders/move', { caseId, folderId: node.id, parentId: moveTo || null, expectedRevision }), '文件夹已移动，folderID 不变') } },
        h('select', { 'aria-label': '目标父文件夹', value: moveTo, onChange: (e) => setMoveTo(e.target.value), style: control }, optionsFor(node.id)),
        h('button', { type: 'submit', disabled: disabled, style: primaryControl }, '保存移动'),
        button('取消', () => setEditing(null), disabled)),
      renderTree(node.children, depth + 1)))
    return h('section', { 'data-case-folders': true, style: { padding: '8px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '案卷夹'),
      h('p', { style: { color: color.muted } }, `逻辑案卷树（${folders.length} 夹）；同父下同名唯一，套用模板只补缺，不删自建夹、不动原件。`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('input', { 'aria-label': '新文件夹名称', placeholder: '新文件夹名称', value: name, onChange: (e) => setName(e.target.value), style: control }),
        h('select', { 'aria-label': '新建父文件夹', value: parentId, onChange: (e) => setParentId(e.target.value), style: control }, optionsFor(null)),
        button('新建文件夹', () => { if (!name.trim()) { setError('请填写文件夹名称'); return } run(() => call('/folders/create', { caseId, parentId: parentId || null, name: name.trim(), expectedRevision }), '文件夹已新建') }, disabled || !name.trim(), { 'data-folder-create-root': true }),
        h('select', { 'aria-label': '选择夹模板', value: templateId, onChange: (e) => setTemplateId(e.target.value), style: control }, [h('option', { key: 'none', value: '' }, '选择夹模板')].concat(templates.map((tpl) => h('option', { key: tpl.id, value: tpl.id }, tpl.name)))),
        button('套用模板', () => { if (!templateId) { setError('请先选择夹模板'); return } run(() => call('/folders/apply-template', { caseId, templateId, expectedRevision }), (value) => `模板已套用：新增 ${value?.createdCount ?? 0} 夹`) }, disabled || !templateId, { 'data-folder-apply-template': true })),
      !data ? h('p', { style: { color: color.muted } }, '正在读取案卷夹…') : folders.length === 0 ? h('p', { style: { color: color.muted } }, '暂无案卷夹。') : renderTree(data.tree || []))
  }
  function CaseArchiveTab({ caseRow, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const row = caseRow || {}
    const lifecycle = row.lifecycle || 'active'
    const lifecycleLabel = { active: '在办（active）', archived: '已归档（archived）', trash: '回收站（trash）' }[lifecycle] || lifecycle
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [localBusy, setLocalBusy] = useState(false)
    const [blocking, setBlocking] = useState(null)
    const [archive, setArchive] = useState(null)
    const [yaml, setYaml] = useState(null)
    const disabled = busy || localBusy
    const act = async (fn, ok) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const value = await fn()
        setNotice(typeof ok === 'function' ? ok(value) : ok)
        if (onChanged) await onChanged()
        return value
      } catch (e) {
        const stale = e.status === 409 || e.payload?.code === 'revision_conflict'
        setError(stale && e.payload?.code !== 'purge_blocked' ? '案件版本已变化，请刷新后重试：' + e.message : e.message)
        if (stale && e.payload?.code !== 'purge_blocked' && onChanged) await onChanged()
      } finally { setLocalBusy(false) }
    }
    const changeLifecycle = (path, label) => act(() => call('/workbench/' + path, { id: row.id, expectedRevision: row.revision }), label)
    const probePurge = async () => {
      setLocalBusy(true); setError(''); setNotice(''); setBlocking(null)
      try {
        await call('/workbench/purge', { id: row.id })
      } catch (e) {
        if (e.payload?.code === 'purge_blocked' || (Array.isArray(e.payload?.blocking) && e.payload.blocking.length)) {
          setBlocking(e.payload?.blocking || []); setError(e.message || '存在阻止永久清理的事项'); setLocalBusy(false); return
        }
        if (e.payload?.code !== 'purge_unconfirmed' && e.status !== 400) { setError(e.message); setLocalBusy(false); return }
      }
      const confirmed = window.confirm(`无阻止项。确认永久清理案件「${row.title}」？此操作删除案件主档与文件区，不可恢复。`)
      if (!confirmed) { setNotice('已取消永久清理，未删除任何数据。'); setLocalBusy(false); return }
      try {
        await call('/workbench/purge', { id: row.id, confirm: true })
        setNotice('案件已永久清理')
        if (onChanged) await onChanged()
      } catch (e) { setError(e.message) } finally { setLocalBusy(false) }
    }
    const purgeAfter = row.purgeAfter ?? row.purge_after
    return h('section', { 'data-case-archive': true, style: { padding: '8px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '结案案卷'),
      h('p', null, '案件生命周期：', h('strong', { 'data-case-lifecycle': lifecycle }, lifecycleLabel), row.previousStatus ? `（恢复前状态 ${row.previousStatus}）` : '', ' · 业务状态：', ({ draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }[row.case_status] || row.case_status || '未知')),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
        lifecycle === 'active' && button('归档', () => changeLifecycle('archive', '案件已归档（lifecycle=archived）'), disabled, { 'data-lifecycle-action': 'archive' }),
        lifecycle !== 'trash' && button('移入回收站', () => changeLifecycle('trash', '案件已移入回收站（可恢复）'), disabled, { 'data-lifecycle-action': 'trash' }),
        lifecycle !== 'active' && button('恢复', () => changeLifecycle('restore', '案件已恢复到在办（lifecycle=active）'), disabled, { 'data-lifecycle-action': 'restore' }),
        lifecycle === 'trash' && button('永久清理', probePurge, disabled, { 'data-lifecycle-action': 'purge' })),
      lifecycle === 'trash' && h('p', { 'data-purge-after': String(purgeAfter ?? '') }, '可清理时间（purge_after，仅提示不自动删除）：' + (purgeAfter ? new Date(purgeAfter).toLocaleString() : '未登记') + '；到期仍需人工确认，原件在确认前均在。'),
      blocking && blocking.length > 0 && h('div', { 'data-purge-blocking': true, role: 'note' },
        h('p', null, '永久清理被以下事项阻止，未删除任何数据：'),
        h('ul', null, blocking.map((item, index) => h('li', { key: index, 'data-blocking-kind': item.kind }, item.message || JSON.stringify(item))))),
      h('div', { style: { borderTop: '1px solid var(--ds-border)', paddingTop: 10, marginTop: 10 } },
        h('p', null, '案卷产物：', archive?.archivePath ? h('strong', null, archive.archivePath) : '尚未生成（结案保存时自动生成，或点击重新生成）'),
        archive && archive.partial && archive.partial.length > 0 && h('p', { role: 'note', 'data-archive-partial': true }, '部分子项读取失败（partial）：' + archive.partial.join('、')),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
          button('重新生成', () => act(async () => { const value = await call('/case-files/close-archive', { caseId: row.id }); setArchive(value); return value }, (value) => '结案案卷已生成：' + value.archivePath), disabled, { 'data-archive-regenerate': true }),
          button('导出 case.yaml', () => act(async () => { const value = await call('/case-files/export-yaml', { caseId: row.id }); setYaml(value); return value }, (value) => 'case.yaml 已导出：' + value.path), disabled, { 'data-export-case-yaml': true })),
        yaml && h('p', { 'data-yaml-path': yaml.path }, '最近导出：' + yaml.filename + (yaml.timestamped ? '（原 case.yaml/AGENTS.md 受保护，改写带时间戳新文件）' : ''))))
  }
  /* P13-W19（A0757）：案件详情「用量与来源」区块。按案聚合补充遥测（线程/请求/token/工具耗时/存储）；
     price_state='unknown' 标「价格未知」、'zero' 标「零消费」，两者不合并为 0；partial 时顶部显因；
     清除仅清本案补充遥测，确认文案写明原生聊天与原生 usage 账不受影响。 */
  function renderTelemetrySection({ caseId, api: requestApi }) {
    const [summary, setSummary] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => { const value = await requestApi('/telemetry/summary?caseId=' + encodeURIComponent(caseId)); setSummary(value); return value }
    useEffect(() => {
      let active = true
      setSummary(null); setError(''); setNotice('')
      requestApi('/telemetry/summary?caseId=' + encodeURIComponent(caseId))
        .then((value) => { if (active) setSummary(value) })
        .catch((e) => { if (active) setError(e.message) })
      return () => { active = false }
    }, [caseId])
    const clear = async () => {
      if (!window.confirm('仅清除本案补充遥测（本遥测库中本案记录）；原生聊天记录与原生 usage 账不受影响，不会被删除。确认清除？')) return
      setBusy(true); setError(''); setNotice('')
      try {
        const result = await requestApi('/telemetry/clear', { caseId })
        setNotice(result.message || '已清除本案补充遥测；原生聊天记录与原生 usage 账不受影响')
        await load()
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const priceTag = (row) => row.price_state === 'unknown' ? '价格未知' : row.price_state === 'zero' ? '零消费' : ('$' + (typeof row.costUsd === 'number' ? row.costUsd.toFixed(4) : '—'))
    const rows = summary?.rows || []
    return h('section', { 'data-case-telemetry': true, 'aria-label': '用量与来源', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '用量与来源'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      !summary ? (!error && h('p', { style: { color: color.muted } }, '正在读取本案用量…')) : h(React.Fragment, null,
        summary.partial && h('p', { role: 'status', 'data-telemetry-partial': true, style: { color: color.danger } }, '部分结果：' + (summary.partialReason || '聚合未完整')),
        h('p', { 'data-telemetry-totals': true }, `线程 ${summary.threads} · 请求 ${summary.requests} · token ${summary.tokens.total}（输入 ${summary.tokens.input} / 输出 ${summary.tokens.output} / 推理 ${summary.tokens.reasoning} / 缓存读 ${summary.tokens.cacheRead} / 缓存写 ${summary.tokens.cacheWrite}）`),
        h('p', { 'data-telemetry-price': true }, `已计价 ${summary.price.pricedCount} 行 $${Number(summary.price.pricedCostUsd).toFixed(4)} · 零消费 ${summary.price.zeroCount} 行 · 价格未知 ${summary.price.unknownCount} 行`),
        summary.unbound > 0 && h('p', { 'data-telemetry-unbound': true }, `未归属事件 ${summary.unbound}（无 caseId 映射，未计入任何案件）`),
        h('p', { 'data-telemetry-storage': true, style: { color: color.muted } }, `本遥测库占用 ${summary.storage.totalBytes} 字节（db ${summary.storage.dbBytes} / wal ${summary.storage.walBytes} / shm ${summary.storage.shmBytes}）；` + (summary.historyNote || '历史未采集')),
        (summary.tools || []).length > 0
          ? h('div', { 'data-telemetry-tools': true },
            h('strong', null, '工具耗时'),
            h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
              h('thead', null, h('tr', null, ['工具', '调用', '总耗时(ms)', '平均(ms)', '最大(ms)'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted } }, t)))),
              h('tbody', null, summary.tools.map((tool) => h('tr', { key: tool.tool, 'data-telemetry-tool': tool.tool },
                h('td', { style: { padding: 6 } }, tool.tool), h('td', { style: { padding: 6 } }, tool.calls), h('td', { style: { padding: 6 } }, tool.totalDurationMs),
                h('td', { style: { padding: 6 } }, tool.avgDurationMs ?? '—'), h('td', { style: { padding: 6 } }, tool.maxDurationMs ?? '—'))))))
          : h('p', { style: { color: color.muted } }, '暂无工具调用记录'),
        rows.length > 0 && h('div', { 'data-telemetry-rows': true, style: { maxHeight: 260, overflow: 'auto', marginTop: 8 } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
            h('thead', null, h('tr', null, ['时间', '线程', '模型', 'token', '费用'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted } }, t)))),
            h('tbody', null, rows.slice().reverse().map((row, index) => h('tr', { key: row.ts + '-' + index, 'data-price-state': row.price_state },
              h('td', { style: { padding: 6 } }, new Date(row.ts).toLocaleString()),
              h('td', { style: { padding: 6 } }, row.threadId),
              h('td', { style: { padding: 6 } }, row.model || '—'),
              h('td', { style: { padding: 6 } }, (row.tokens.input + row.tokens.output + row.tokens.reasoning + row.tokens.cache.read + row.tokens.cache.write)),
              h('td', { style: { padding: 6 }, 'data-price-label': row.price_state }, priceTag(row))))))),
        h('div', { style: { marginTop: 8 } }, button('清除本案补充遥测', clear, busy, { 'data-telemetry-clear': true }))))
  }
  /* P13-W19（K0459）：「AI 执行记录」区块——现 case_ai_requests 台账；reviewed 行并排展示
     原建议与人工定稿、决定、理由、输入 revision、对象 ID；未返回 usage 的行显示「无用量回执」不显示 0。 */
  function renderAiReviewList({ caseId, api: requestApi }) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    useEffect(() => {
      let active = true
      setData(null); setError('')
      requestApi('/ai-requests?caseId=' + encodeURIComponent(caseId))
        .then((value) => { if (active) setData(value) })
        .catch((e) => { if (active) setError(e.message) })
      return () => { active = false }
    }, [caseId])
    const statusLabel = { pending: '待处理', bridge_missing: '通道未接', running: '进行中', done: '已完成', failed: '失败', error: '失败', aborted: '已中止', stale: '已过期', reviewed: '已复核' }
    const decisionLabel = { adopted: '采用', rejected: '驳回', edited: '人工修改后采用' }
    const rows = data?.requests || []
    return h('section', { 'data-case-ai-reviews': true, 'aria-label': 'AI 执行记录', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, 'AI 执行记录'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      !data ? (!error && h('p', { style: { color: color.muted } }, '正在读取 AI 执行记录…')) :
      rows.length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无 AI 执行记录。') :
      rows.map((row) => {
        const result = row.result && typeof row.result === 'object' ? row.result : null
        const reviewed = row.status === 'reviewed' && result
        return h('div', { key: row.id, 'data-ai-request-id': row.id, 'data-ai-request-status': row.status, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('strong', null, row.kind),
            h('span', null, statusLabel[row.status] || row.status),
            h('span', { style: { color: color.muted } }, new Date(row.createdAt).toLocaleString())),
          reviewed && h('div', { 'data-ai-review-detail': row.id, style: { marginTop: 8 } },
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
              h('div', { 'data-ai-review-suggestion': true }, h('strong', null, '原建议'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, result.suggestion ?? '（无）')),
              h('div', { 'data-ai-review-final': true }, h('strong', null, '人工定稿'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, result.finalText ?? '（无）'))),
            h('p', null, '决定：' + (decisionLabel[result.decision] || result.decision || '—')),
            h('p', null, '理由：' + (result.reason || '—')),
            h('p', null, '输入版本：' + (result.inputRevision ?? '—') + ' · 对象：' + (result.objectType || '—') + ' · 对象 ID：' + (result.objectId || '—')),
            h('p', { 'data-ai-review-usage': result.usage ? 'present' : 'absent' }, result.usage ? ('用量回执：' + JSON.stringify(result.usage)) : '无用量回执')))
      }))
  }
  /* P13-W23（K0472/K0463/K0466/K0464/K0468/U0280）：案件分析读面三区块——
     AnalysisOverviewPanel（总览计数+运行列表+发布登记）、EventStreamList（游标事件流）、
     PreparationChecklist（办理准备九步按钮，逐点触发拥有者入口，不串跑不调 AI）。 */
  const ANALYSIS_STATUS_LABEL = { pending: '待核', reviewed: '已复核', bridge_missing: '桥未接', failed: '失败', error: '失败', running: '运行中', done: '已完成', aborted: '已中止', stale: '已过期' }
  const ANALYSIS_DECISION_LABEL = { adopted: '采用', rejected: '驳回', edited: '人工修改后采用' }

  function EventStreamList({ caseId, api: requestApi, onOpenCase, limit = 50 }) {
    const request = requestApi || api
    const [events, setEvents] = useState([])
    const [cursor, setCursor] = useState(null)
    const [hasMore, setHasMore] = useState(false)
    const [loading, setLoading] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [error, setError] = useState('')
    const seq = useRef(0)
    const load = async (before) => {
      const token = ++seq.current
      setLoading(true); setError('')
      try {
        const query = '/analysis/events?caseId=' + encodeURIComponent(caseId) + '&limit=' + encodeURIComponent(String(limit)) + (before ? '&before=' + encodeURIComponent(before) : '')
        const page = await request(query)
        if (token !== seq.current) return
        setEvents((old) => before ? [...old, ...(page.events || [])] : (page.events || []))
        setCursor(page.nextCursor ?? null)
        setHasMore(Boolean(page.hasMore))
        setLoaded(true)
      } catch (e) {
        // 请求失败或中止：cursor 不前进、列表不追加（重试同一 cursor 不重不漏）
        if (token === seq.current) setError(e.message)
      } finally {
        if (token === seq.current) setLoading(false)
      }
    }
    useEffect(() => {
      setEvents([]); setCursor(null); setHasMore(false); setLoaded(false); setError('')
      load(null)
      return () => { seq.current++ }
    }, [caseId, limit])
    const loadMore = () => { if (hasMore && cursor && !loading) load(cursor) }
    return h('div', { 'data-event-stream': true, 'data-event-next-cursor': cursor || '', style: { marginTop: 10 } },
      h('strong', null, '工作流事件流'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      !loaded && !error && h('p', { style: { color: color.muted } }, '正在读取事件流…'),
      loaded && events.length === 0 && h('p', { style: { color: color.muted } }, '本案尚无工作流事件。'),
      events.length > 0 && h('ul', { 'data-event-list': true, style: { listStyle: 'none', margin: '6px 0', padding: 0 } },
        events.map((ev) => {
          const subject = typeof ev.subject === 'string' ? ev.subject : (ev.object?.subject || '')
          const locator = ev.object?.subject || subject
          return h('li', { key: ev.id, 'data-event-id': ev.id, 'data-event-kind': ev.kind, style: { padding: '6px 0', borderBottom: '1px solid var(--ds-border)' } },
            h('span', null, ev.kind), ' · ', h('span', { style: { color: color.muted } }, new Date(ev.createdAt).toLocaleString()), ' · ',
            (subject && subject.startsWith('case') && onOpenCase)
              ? h('button', { type: 'button', 'data-event-subject': subject, onClick: () => onOpenCase(subject), style: { ...control, padding: '2px 6px' } }, locator)
              : h('span', { 'data-event-subject': subject }, locator || '—'))
        })),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' } },
        h('span', { 'data-event-count': events.length, style: { color: color.muted } }, '已显示 ' + events.length + ' 条'),
        hasMore && button('加载更多事件', loadMore, loading || !cursor, { 'data-event-more': true }),
        loaded && !hasMore && h('span', { style: { color: color.muted } }, '已到末尾')))
  }

  function AnalysisOverviewPanel({ caseId, api: requestApi, onOpenCase, focusToken = 0, eventLimit = 50, onLocateSource, updates = [] }) {
    const request = requestApi || api
    const PAGE = 20
    const [overview, setOverview] = useState(null)
    const [runs, setRuns] = useState(null)
    const [offset, setOffset] = useState(0)
    const [expanded, setExpanded] = useState('')
    const [docIds, setDocIds] = useState({})
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    // P13-W52（C014）：/analysis/stale 陈旧标注按 requestId 对齐到行。
    const [staleMarks, setStaleMarks] = useState({})
    const sectionRef = useRef(null)
    const seq = useRef(0)
    const load = async (nextOffset = offset) => {
      const token = ++seq.current
      setError('')
      try {
        const [ov, rv, sv] = await Promise.all([
          request('/analysis/overview?id=' + encodeURIComponent(caseId)),
          request('/analysis/runs?caseId=' + encodeURIComponent(caseId) + '&limit=' + PAGE + (nextOffset > 0 ? '&offset=' + nextOffset : '')),
          request('/analysis/stale?caseId=' + encodeURIComponent(caseId)),
        ])
        if (token !== seq.current) return
        setOverview(ov); setRuns(rv)
        setStaleMarks(Object.fromEntries(((sv && sv.results) || []).map((row) => [row.id, row])))
      } catch (e) {
        if (token === seq.current) setError(e.message)
      }
    }
    // P13-W52（C014）：「刷新此产物」＝用户显式触发走现复核重跑路径（案件画像抽取 reaggregate）；
    // 无自动重算，旧结果行保留可回查。
    const refreshRun = async (row) => {
      setBusy(true); setError(''); setNotice('')
      try {
        await request('/extraction/reaggregate', { caseId })
        setNotice('已提交显式重跑（' + row.id + ' 所在分析族）；旧结果版本保留可回查。')
        await load(offset)
      } catch (e) {
        setError(e.message)
      } finally { setBusy(false) }
    }
    useEffect(() => { setOverview(null); setRuns(null); setOffset(0); setExpanded(''); setNotice(''); setError(''); load(0); return () => { seq.current++ } }, [caseId])
    // P13-W51（U0346）：同案更新先本地按 id 分派（异案整批拒绝、已删行不复活），随后立即重取服务端权威列表覆盖。
    useEffect(() => {
      if (!Array.isArray(updates) || updates.length === 0) return
      setRuns((current) => current ? { ...current, runs: applyCaseUpdateList(caseId, current.runs || [], updates) } : current)
      load(offset)
    }, [updates, caseId])
    useEffect(() => { if (focusToken > 0) { try { sectionRef.current?.scrollIntoView?.({ block: 'start' }) } catch { /* jsdom 无滚动 */ } } }, [focusToken])
    const goto = (next) => { setOffset(next); load(next) }
    const publish = async (row) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const result = await request('/analysis/publish', {
          caseId, requestId: row.id, confirm: true,
          expectedRevision: overview?.case?.revision,
          ...(docIds[row.id]?.trim() ? { documentId: docIds[row.id].trim() } : {}),
        })
        setNotice('已登记发布：' + result.id)
        await load(offset)
      } catch (e) {
        setError(e.message) // 409「未经人工复核」/「输入基准已陈旧」原样显示
      } finally { setBusy(false) }
    }
    const rows = runs?.runs || []
    const total = runs?.total ?? rows.length
    const pageNo = Math.floor(offset / PAGE) + 1
    const counts = overview?.counts?.runs || { pending: 0, reviewed: 0, bridge_missing: 0, failed: 0 }
    return h('section', { ref: sectionRef, 'data-analysis-overview': true, 'aria-label': '分析', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '分析'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      overview && h('div', { 'data-analysis-counts': true, style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('span', { 'data-analysis-count': 'pending' }, '待核 ' + counts.pending),
        h('span', { 'data-analysis-count': 'reviewed' }, '已复核 ' + counts.reviewed),
        h('span', { 'data-analysis-count': 'bridge_missing' }, '桥未接 ' + counts.bridge_missing),
        h('span', { 'data-analysis-count': 'failed' }, '失败 ' + counts.failed),
        (overview.coverage?.partial || []).length > 0 && h('span', { role: 'note', style: { color: color.danger } }, '部分来源不可用：' + overview.coverage.partial.join('、')),
        h('span', { style: { color: color.muted } }, overview.scope)),
      !runs ? (!error && h('p', { style: { color: color.muted } }, '正在读取分析运行…')) :
      rows.length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无 AI 分析运行。') :
      h('div', null, rows.map((row) => {
        const stale = row.stale === true
        const open = expanded === row.id
        const opinionSource = row.source || (row.result && typeof row.result === 'object' ? row.result.source : null)
        const opinionBlocks = row.blocks ?? (row.result && typeof row.result === 'object' ? row.result.blocks : null)
        return h('div', { key: row.id, 'data-analysis-run': row.id, 'data-run-stale': stale ? 'true' : 'false', 'data-run-status': row.status, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('strong', null, row.kind),
            h('span', { 'data-run-badge': row.status }, ANALYSIS_STATUS_LABEL[row.status] || row.status),
            stale && h('span', { 'data-run-stale-badge': true, style: { background: '#fff3b0', color: '#6b5300', padding: '1px 6px', borderRadius: 4 } }, '输入已变化'),
            h(StaleMarkChip, { mark: staleMarks[row.id], onRefresh: () => refreshRun(row), busy }),
            row.published && h('span', { 'data-run-published': true }, '已发布定稿'),
            h('span', { style: { color: color.muted } }, new Date(row.createdAt).toLocaleString()),
            button(open ? '收起' : '展开', () => setExpanded(open ? '' : row.id), false, { 'data-run-toggle': row.id }),
            button('发布为律师定稿', () => publish(row), busy || stale, { 'data-run-publish': row.id }),
            opinionSource && onLocateSource && button('定位来源', () => onLocateSource({ id: row.id, caseId: row.caseId || caseId, source: opinionSource, blocks: opinionBlocks }), false, { 'data-locate-source': row.id }),
            h('input', { 'aria-label': '文书ID（可选）', placeholder: '文书ID（可选）', value: docIds[row.id] || '', style: { ...control, minWidth: 120 }, onChange: (e) => setDocIds((old) => ({ ...old, [row.id]: e.target.value })) })),
          open && h('div', { 'data-run-detail': row.id, style: { marginTop: 8 } },
            row.parse_error && h('p', { role: 'note', style: { color: color.danger } }, '结果解析失败：' + String(row.result ?? '')),
            h('p', null, '建议：' + (row.suggestion ?? '—')),
            h('p', null, '定稿：' + (row.finalText ?? '—')),
            h('p', null, '决定：' + (ANALYSIS_DECISION_LABEL[row.decision] || row.decision || '—')),
            h('p', null, '理由：' + (row.reason || '—')),
            h('p', { style: { color: color.muted } }, '输入基准版本：' + row.basisRevision + ' · 复核：' + (row.reviewed ? '是' : '否') + ' · 发布：' + (row.published ? '是' : '否'))))
      })),
      runs && h('div', { 'data-analysis-pagination': true, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
        button('上一页', () => goto(Math.max(0, offset - PAGE)), busy || offset <= 0, { 'data-runs-prev': true }),
        h('span', { 'data-runs-page': true }, '第 ' + pageNo + ' 页 · 共 ' + total + ' 条'),
        button('下一页', () => goto(offset + PAGE), busy || offset + PAGE >= total, { 'data-runs-next': true })),
      h(EventStreamList, { caseId, api: request, onOpenCase, limit: eventLimit }))
  }

  const PREPARATION_STEPS = [
    { key: 'facts', label: '事实整理', page: 'juscite-cases-workbench', target: { view: 'facts' } },
    { key: 'issues', label: '争点梳理', page: 'juscite-knowledge', target: {} },
    { key: 'research', label: '类案研究', page: 'juscite-knowledge', target: {} },
    { key: 'contract', label: '合同/文件审查', page: 'case-nonlit', target: {} },
    { key: 'draft', label: '文书初稿', page: 'docs-writing', target: {} },
    { key: 'evidence', label: '证据核对', page: 'juscite-cases-workbench', target: { view: 'evidence' } },
    { key: 'deadline', label: '期限核对', page: 'butler-deadlines', target: {} },
    { key: 'notes', label: '沟通记录', local: 'notes' },
    { key: 'closing', label: '结案评估', local: 'analysis' },
  ]

  function PreparationChecklist({ caseId, onNavigateApplication, onOpenNotes, onOpenAnalysis }) {
    const [unavailable, setUnavailable] = useState({})
    const [notice, setNotice] = useState('')
    const [lastNav, setLastNav] = useState(null)
    const click = (step) => {
      if (step.local === 'notes') { onOpenNotes?.(); setNotice('已切换到本页「办案笔记」页签'); return }
      if (step.local === 'analysis') { onOpenAnalysis?.(); setNotice('已定位到本页「分析」区块'); return }
      const target = { caseId, ...(step.target || {}) }
      if (!onNavigateApplication?.(step.page, target)) {
        setUnavailable((old) => ({ ...old, [step.key]: true }))
        setNotice(step.label + '：入口未接入')
        return
      }
      setLastNav({ key: step.key, page: step.page })
      setNotice('已打开「' + step.label + '」入口')
    }
    return h('section', { 'data-preparation-checklist': true, 'aria-label': '办理准备', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '办理准备'),
      h('p', { style: { color: color.muted } }, '每一步只触发该步拥有者的入口；未接入的步骤不影响其余步骤与直接写文书。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, PREPARATION_STEPS.map((step) => {
        const missing = unavailable[step.key] === true
        return button(step.label + (missing ? '（入口未接入）' : ''), () => click(step), missing, {
          key: step.key, 'data-prep-step': step.key,
          'data-prep-unavailable': missing ? 'true' : 'false',
          'aria-label': '办理准备 ' + step.label + (missing ? ' 入口未接入' : ''),
        })
      })),
      notice && h('p', { role: 'status', 'data-prep-notice': true }, notice),
      lastNav && h('span', { 'data-prep-last-nav': lastNav.key, style: { display: 'none' } }, lastNav.page))
  }

  /* P13-W51（K0485/U0053/U0205/U0292/U0346）：证据确认状态机、来源回跳、发前新鲜度、
     更新分派与 409 草稿保护——纯函数与组件（只挂现壳入口，不新增总线路由/聊天核）。 */

  /** U0346：同案更新分派（纯函数，不改入参）。updates=[{op:'added'|'updated',row,caseId?}]；
      任一更新显式携带异案 caseId → 整批拒绝（返回原 rows）；updated 只替换现存同 id 行
      （已删行不复活），added 同 id 忽略、否则追加。 */
  function applyCaseUpdateList(currentCaseId, rows, updates) {
    const current = Array.isArray(rows) ? rows : []
    const list = Array.isArray(updates) ? updates : []
    if (typeof currentCaseId !== 'string' || currentCaseId === '') return current
    for (const update of list) {
      if (!update || typeof update !== 'object') continue
      const caseId = update.caseId ?? update.case_id ?? update.row?.caseId ?? update.row?.case_id
      if (typeof caseId === 'string' && caseId !== '' && caseId !== currentCaseId) return current
    }
    const out = current.slice()
    for (const update of list) {
      if (!update || typeof update !== 'object' || !update.row || typeof update.row !== 'object') continue
      const row = update.row
      if (typeof row.id !== 'string' || row.id === '') continue
      const at = out.findIndex((item) => item && item.id === row.id)
      if (update.op === 'updated') {
        if (at >= 0) out[at] = row
      } else if (update.op === 'added') {
        if (at < 0) out.push(row)
      }
    }
    return out
  }

  /** U0205：发前引用新鲜度判定/请求串构建（纯函数）。snapshot 为上次选择快照 {caseId,revision,refs}；
      current 为当前 {caseId,revision,refs}；results 为 /workbench/freshness 服务端结果。
      返回 {allowed, snapshotValid, stale, message, query}。 */
  function buildReferenceFreshness(snapshot, current, results) {
    const now = current && typeof current === 'object' ? current : {}
    const caseId = typeof now.caseId === 'string' ? now.caseId : ''
    const refs = Array.isArray(now.refs)
      ? now.refs.filter((ref) => ref && typeof ref.evidenceId === 'string' && ref.evidenceId !== '')
      : []
    if (refs.length === 0) return { allowed: true, snapshotValid: false, stale: [], message: '', query: '' }
    const normalized = refs.map((ref) => ({ evidenceId: ref.evidenceId, revision: ref.revision, ...(typeof ref.name === 'string' && ref.name ? { name: ref.name } : {}) }))
    const prev = snapshot && typeof snapshot === 'object' ? snapshot : null
    const snapshotValid = !!prev && prev.caseId === caseId && prev.revision === now.revision
      && Array.isArray(prev.refs) && prev.refs.length === normalized.length
      && prev.refs.every((ref, index) => ref && ref.evidenceId === normalized[index].evidenceId && ref.revision === normalized[index].revision)
    if (!snapshotValid) {
      return { allowed: false, snapshotValid: false, stale: normalized.map((ref) => ({ ...ref, stale: true })), message: '案件或引用已变化，请重新选择引用', query: '' }
    }
    const query = 'caseId=' + encodeURIComponent(caseId) + '&refs=' + encodeURIComponent(JSON.stringify(normalized.map(({ evidenceId, revision }) => ({ evidenceId, revision }))))
    if (!Array.isArray(results)) return { allowed: false, snapshotValid: true, stale: [], message: '', query }
    const freshById = new Map(results.filter((row) => row && typeof row.evidenceId === 'string').map((row) => [row.evidenceId, row.fresh === true]))
    const stale = normalized.filter((ref) => freshById.get(ref.evidenceId) !== true)
    if (stale.length > 0) {
      return { allowed: false, snapshotValid: true, stale, message: '引用已变化：' + stale.map((ref) => ref.name || ref.evidenceId).join('、') + '，请重新选择', query }
    }
    return { allowed: true, snapshotValid: true, stale: [], message: '', query }
  }

  /** U0205：发送前过闸——本地快照失效直接阻断；快照有效则调 /workbench/freshness 复核。 */
  async function verifyReferenceFreshness({ api: requestApi, snapshot, current }) {
    const request = requestApi || api
    let outcome = buildReferenceFreshness(snapshot, current)
    if (outcome.allowed || !outcome.snapshotValid) return outcome
    const response = await request('/workbench/freshness?' + outcome.query)
    return buildReferenceFreshness(snapshot, current, response?.results)
  }

  /** U0205：引用 chips + 草稿发送闸（供引用消费方复用；失效 chip 标红、草稿保留，重选重建快照才放行）。 */
  function ReferenceFreshnessBar({ caseId, revision, api: requestApi, initialRefs = [], onSend }) {
    const request = requestApi || api
    const initial = Array.isArray(initialRefs) ? initialRefs : []
    const [refs, setRefs] = useState(initial)
    const [snapshot, setSnapshot] = useState(initial.length ? { caseId, revision, refs: initial } : null)
    const [draft, setDraft] = useState('')
    const [staleIds, setStaleIds] = useState([])
    const [message, setMessage] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const activeSnapshot = snapshot && snapshot.caseId === caseId && snapshot.revision === revision ? snapshot : null
    const selectReferences = (next) => {
      const picked = Array.isArray(next) ? next : []
      setRefs(picked); setSnapshot({ caseId, revision, refs: picked }); setStaleIds([]); setMessage(''); setNotice('')
    }
    const send = async () => {
      if (busy) return
      setBusy(true); setMessage(''); setNotice(''); setStaleIds([])
      try {
        const outcome = await verifyReferenceFreshness({ api: request, snapshot: activeSnapshot, current: { caseId, revision, refs } })
        if (!outcome.allowed) {
          setStaleIds(outcome.stale.map((ref) => ref.evidenceId))
          setMessage(outcome.message || '引用已变化，请重新选择')
          return
        }
        onSend?.({ caseId, revision, refs, draft })
        setNotice('已发送（引用新鲜度通过）')
      } catch (error) {
        setMessage(error.message)
      } finally {
        setBusy(false)
      }
    }
    return h('section', { 'data-reference-freshness': true, 'aria-label': '引用新鲜度', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('strong', null, '引用与发送检查'),
      h('div', { 'data-reference-chips': true, style: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' } },
        refs.map((ref) => {
          const broken = staleIds.includes(ref.evidenceId) || (refs.length > 0 && snapshot !== null && !activeSnapshot)
          return h('span', { key: ref.evidenceId, 'data-reference-chip': ref.evidenceId, 'data-reference-stale': broken ? 'true' : 'false', style: { padding: '2px 6px', borderRadius: 4, border: '1px solid ' + (broken ? color.danger : color.border), color: broken ? color.danger : undefined } }, (ref.name || ref.evidenceId) + (broken ? '（已变化）' : ''))
        })),
      h('textarea', { 'aria-label': '发送草稿', value: draft, rows: 2, style: { ...control, width: '100%' }, onChange: (event) => setDraft(event.target.value) }),
      message && h('p', { role: 'alert', 'data-reference-message': true, style: { color: color.danger } }, message),
      notice && h('p', { role: 'status', 'data-reference-notice': true }, notice),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
        button('发送', send, busy, { 'data-reference-send': true }),
        refs.length > 0 && button('重建引用快照', () => selectReferences(refs.map((ref) => ({ ...ref }))), busy, { 'data-reference-rebuild': true })))
  }

  /** U0053：来源锚点解析（纯函数）。意见行携带 source:{evidenceId,page,blockId} 与块索引 blocks/blockIndex；
      块记录仍在 → 「第 N 页·块 M」；无块记录/已删 → 「第 N 页（仅页级）」；证据不在本案 → 报错零跳转。 */
  function resolveOpinionSource(opinion, evidenceRows) {
    const source = opinion?.source
    if (!source || typeof source !== 'object' || typeof source.evidenceId !== 'string' || !source.evidenceId) {
      return { ok: false, reason: 'invalid', error: '', evidenceId: '', page: null, blockId: '', blockRecorded: false, label: '', target: null }
    }
    const page = Number.isFinite(Number(source.page)) ? Number(source.page) : 0
    const blockId = typeof source.blockId === 'string' ? source.blockId : ''
    const rows = Array.isArray(evidenceRows) ? evidenceRows : []
    if (!rows.some((row) => row && row.id === source.evidenceId)) {
      return { ok: false, reason: 'missing', error: '来源材料不在本案/已失，未跳转', evidenceId: source.evidenceId, page, blockId, blockRecorded: false, label: '', target: null }
    }
    const index = opinion?.blocks ?? opinion?.blockIndex ?? null
    const blockRecorded = blockId !== '' && (Array.isArray(index)
      ? index.some((block) => block && (block.blockId === blockId || block.id === blockId))
      : !!index && typeof index === 'object' && Object.hasOwn(index, blockId))
    const marker = source.block ?? source.blockIndex ?? blockId
    const label = blockRecorded ? `第 ${page} 页·块 ${marker}` : `第 ${page} 页（仅页级）`
    return { ok: true, reason: 'ok', error: '', evidenceId: source.evidenceId, page, blockId, blockRecorded, label,
      target: { caseId: opinion?.caseId || '', evidenceId: source.evidenceId, page, blockId, blockRecorded, label } }
  }

  /** U0053：读取当前案材料并解析来源回跳（切案后到达的迟到响应由 isCurrent 丢弃，不改写当前案）。 */
  async function locateOpinionSourceTarget({ caseId, opinion, loadEvidence, isCurrent }) {
    const current = typeof isCurrent === 'function' ? isCurrent : () => true
    const source = opinion?.source
    if (!source || typeof source !== 'object' || typeof source.evidenceId !== 'string' || !source.evidenceId) return { ok: false, reason: 'invalid', error: '' }
    if (opinion?.caseId && caseId && opinion.caseId !== caseId) return { ok: false, reason: 'other_case', error: '来源材料不在本案/已失，未跳转' }
    if (!current()) return { ok: false, reason: 'superseded', error: '' }
    const value = await loadEvidence(caseId)
    if (!current()) return { ok: false, reason: 'superseded', error: '' }
    const rows = Array.isArray(value) ? value : (Array.isArray(value?.evidence) ? value.evidence : Array.isArray(value?.items) ? value.items : [])
    const resolved = resolveOpinionSource({ ...opinion, caseId: opinion?.caseId || caseId }, rows)
    return { ...resolved, evidence: rows }
  }

  /** K0485+U0292：证据确认弹框——备注草稿保留；409 并排显示服务端新版本，人工按新版重试/放弃。 */
  function EvidenceConfirmDialog({ row, api: requestApi, onClose, onConfirmed }) {
    const request = requestApi || api
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [conflict, setConflict] = useState(null)
    const submit = async (expectedRevision) => {
      if (!row?.id || busy) return
      setBusy(true); setError('')
      try {
        const result = await request('/evidence/confirm', { evidenceId: row.id, expectedRevision, note })
        setConflict(null)
        onConfirmed?.(result)
      } catch (failure) {
        if (failure.status === 409 || failure.payload?.code === 'evidence_revision_conflict') {
          let latest = null
          try {
            const listed = await request('/evidence?caseId=' + encodeURIComponent(row.caseId || ''))
            latest = (listed.evidence || listed.items || []).find((item) => item.id === row.id) || null
          } catch { latest = null }
          setConflict(latest || { ...row, revision: expectedRevision + 1, approvedBy: row.approvedBy || '' })
          setError(failure.message || '证据已被另一窗口修改，请刷新后重新确认')
        } else if (failure.status === 401 || failure.payload?.code === 'identity_unavailable') {
          setError('请先登录后确认')
        } else {
          setError(failure.message || '证据确认未完成')
        }
      } finally { setBusy(false) }
    }
    const revision = conflict ? conflict.revision : row?.revision
    return h('div', { 'data-evidence-confirm-dialog': row?.id || '', role: 'dialog', 'aria-label': '证据确认', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 10, marginTop: 8, background: color.card } },
      h('div', { style: { display: 'grid', gridTemplateColumns: conflict ? '1fr 1fr' : '1fr', gap: 10 } },
        h('div', null,
          h('strong', null, row?.approvedBy ? '重新确认' : '确认证据'),
          h('p', null, row?.name || row?.id || ''),
          h('label', { style: { display: 'grid', gap: 4 } }, '备注',
            h('textarea', { 'aria-label': '证据确认备注', value: note, rows: 3, style: { ...control, width: '100%' }, disabled: busy, onChange: (event) => setNote(event.target.value) })),
          error && h('p', { role: 'alert', 'data-evidence-confirm-error': true, style: { color: color.danger } }, error),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 } },
            button(row?.approvedBy ? '重新确认' : '确认', () => submit(revision), busy, { 'data-evidence-confirm-submit': true }),
            conflict && button('按新版重试', () => submit(conflict.revision), busy, { 'data-evidence-confirm-retry': true }),
            button('放弃', () => onClose?.(), busy, { 'data-evidence-confirm-cancel': true }))),
        conflict && h('div', { 'data-evidence-confirm-conflict': conflict.id || row?.id || '', style: { borderLeft: '1px solid var(--ds-border)', paddingLeft: 10 } },
          h('strong', null, '服务器新版本'),
          h('p', null, '名称：' + (conflict.name || row?.name || '—')),
          h('p', null, '修订：r' + (conflict.revision ?? '—')),
          h('p', null, '当前确认人：' + (conflict.approvedBy || '未确认')))))
  }

  /** K0485：证据行确认动作（行内「已确认·确认人·时间」+ 确认/重新确认弹框）。 */
  function EvidenceConfirmAction({ row, api: requestApi, onConfirmed }) {
    const [open, setOpen] = useState(false)
    const approvedAt = row?.approvedAt ? new Date(row.approvedAt).toLocaleString() : ''
    return h('span', { 'data-evidence-confirm-action': row?.id || '', style: { display: 'inline-flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginLeft: 8 } },
      row?.approvedBy ? h('span', { 'data-evidence-approved': true }, `已确认·${row.approvedBy}·${approvedAt}`) : null,
      button(row?.approvedBy ? '重新确认' : '确认', () => setOpen((value) => !value), false, { 'data-evidence-confirm-open': row?.id || '' }),
      open && h(EvidenceConfirmDialog, { row, api: requestApi, onClose: () => setOpen(false), onConfirmed: (result) => { setOpen(false); onConfirmed?.(result) } }))
  }

  // ── P01-W15：证据页「Bates 编号」入口（有序源证据版本→预览号段→docs bates 产物→
  // 回填证据清单编号列；材料主档不另存正文，ev_ID 保持，Bates 号不冒称材料唯一 ID）──
  function CasesBatesPanel({ caseId, api } = {}) {
    const [records, setRecords] = useState([])
    const [lists, setLists] = useState([])
    const [picked, setPicked] = useState([])
    const [form, setForm] = useState({ prefix: '', digits: 6, start: 1, area: 'BOTTOM_RIGHT', horizontal: 15, vertical: 15, fontSize: 12 })
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [result, setResult] = useState(null)
    const docsRequest = async (path, body) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
      let value = {}
      try { value = JSON.parse(response.body) } catch { value = {} }
      if (!response.ok) throw new Error(value.error || value.message || 'Bates 产物调用失败')
      return value
    }
    const load = async () => {
      setError('')
      try {
        const [recordResult, listResult] = await Promise.all([
          api('/evidence-workbench/items', { caseId, action: 'list' }),
          api('/evidence-lists', { caseId, action: 'read' }),
        ])
        const recordRows = Array.isArray(recordResult.items) ? recordResult.items : []
        setRecords(recordRows)
        setLists(Array.isArray(listResult.lists) ? listResult.lists : [])
        setPicked(previous => previous.filter(id => recordRows.some(row => row.id === id)))
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    }
    useEffect(() => { void load() }, [caseId])
    const move = (index, delta) => {
      const next = picked.slice()
      const target = index + delta
      if (target < 0 || target >= next.length) return
      const [entry] = next.splice(index, 1)
      next.splice(target, 0, entry)
      setPicked(next); setResult(null)
    }
    const params = () => ({
      prefix: String(form.prefix || ''), digits: Number(form.digits), start: Number(form.start),
      area: form.area, horizontal: Number(form.horizontal), vertical: Number(form.vertical), fontSize: Number(form.fontSize),
    })
    const run = async action => {
      if (!picked.length) { setError('先按顺序选择源证据版本'); return }
      setBusy(true); setError(''); setResult(null)
      try {
        const sources = []
        for (const id of picked) {
          const record = records.find(row => row.id === id)
          if (!record) throw new Error('证据记录不存在：' + id)
          const original = await api('/evidence-workbench/items', { caseId, action: 'original', id, revision: record.revision })
          const file = original.original || {}
          if (typeof file.base64 !== 'string' || !file.base64) throw new Error('无法读取原件：' + (record.name || id))
          sources.push({
            name: file.filename || record.name || 'evidence.pdf', contentBase64: file.base64,
            sourceFid: record.fid || record.sourceId || record.id, revision: record.sourceRevision || record.revision,
          })
        }
        const value = await docsRequest('bates', { action, sources, params: params(), caseId })
        setResult(value)
        if (value.status !== 'ok') setError((value.errors || []).map(row => (row.sourceFid || '') + ' ' + row.code + '：' + row.error).join('；') || value.error || 'Bates 未全部完成')
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
      finally { setBusy(false) }
    }
    const batesForEvidence = (materialFid, revision) => {
      const rows = result && Array.isArray(result.items) ? result.items : []
      const matched = rows.filter(row => row.sourceFid === materialFid && (!revision || row.revision === revision))
      if (!matched.length) return ''
      const pages = new Map(matched.map(row => [row.sourcePage, row.bates]))
      return Array.from(pages.keys()).sort((a, b) => a - b).map(page => pages.get(page)).join('–')
    }
    return h('details', { style: { margin: '12px 0' }, 'data-cases-bates': '1', onToggle: e => { if (e.currentTarget.open) void load() } },
      h('summary', null, 'Bates 编号'),
      !records.length && h('p', { style: { color: color.muted } }, '本案暂无证据记录；先在证据工作台登记证据后选择有序源版本。'),
      records.length > 0 && h('div', null,
        h('p', { style: { color: color.muted } }, '按证据记录选择有序源版本：Bates 号只作卷宗页码，不替代证据 ev_ID / 材料唯一 ID；原件正文不另存材料主档。'),
        records.map(row => h('label', { key: row.id, style: { display: 'inline-flex', gap: 6, marginRight: 12 } },
          h('input', { type: 'checkbox', 'data-cases-bates-record': row.id, checked: picked.includes(row.id), onChange: () => setPicked(ids => ids.includes(row.id) ? ids.filter(x => x !== row.id) : [...ids, row.id]) }),
          (row.name || row.id) + ' · ev_ID ' + (row.fid || row.sourceId || row.id) + ' · r' + row.revision)),
        picked.length > 0 && h('ol', { 'data-cases-bates-order': '1' }, picked.map((id, index) => {
          const row = records.find(item => item.id === id)
          return h('li', { key: id }, (row?.name || id),
            index > 0 && h('button', { type: 'button', disabled: busy, onClick: () => move(index, -1) }, '上移'),
            index < picked.length - 1 && h('button', { type: 'button', disabled: busy, onClick: () => move(index, 1) }, '下移'),
            h('button', { type: 'button', disabled: busy, onClick: () => setPicked(ids => ids.filter(x => x !== id)) }, '移出'))
        })),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '8px 0' } },
          h('label', null, '前缀', h('input', { style: control, 'data-cases-bates-prefix': '1', value: form.prefix, disabled: busy, onChange: e => setForm({ ...form, prefix: e.target.value }) })),
          h('label', null, '位数', h('input', { style: control, type: 'number', min: 1, value: form.digits, disabled: busy, onChange: e => setForm({ ...form, digits: e.target.value }) })),
          h('label', null, '起始号', h('input', { style: control, type: 'number', min: 0, value: form.start, disabled: busy, onChange: e => setForm({ ...form, start: e.target.value }) })),
          h('label', null, '区域', h('select', { style: control, 'aria-label': 'Bates 区域', value: form.area, disabled: busy, onChange: e => setForm({ ...form, area: e.target.value }) },
            [['BOTTOM_RIGHT', '右下'], ['BOTTOM_LEFT', '左下'], ['TOP_RIGHT', '右上'], ['TOP_LEFT', '左上']].map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', null, '水平偏移', h('input', { style: control, type: 'number', min: 0, value: form.horizontal, disabled: busy, onChange: e => setForm({ ...form, horizontal: e.target.value }) })),
          h('label', null, '垂直偏移', h('input', { style: control, type: 'number', min: 0, value: form.vertical, disabled: busy, onChange: e => setForm({ ...form, vertical: e.target.value }) })),
          h('label', null, '字号', h('input', { style: control, type: 'number', min: 0.5, step: 0.5, value: form.fontSize, disabled: busy, onChange: e => setForm({ ...form, fontSize: e.target.value }) }))),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' } },
          h('button', { type: 'button', style: control, disabled: busy || !picked.length, 'data-cases-bates-preview': '1', onClick: () => run('preview') }, '预览号段'),
          h('button', { type: 'button', style: control, disabled: busy || !picked.length, 'data-cases-bates-generate': '1', onClick: () => run('generate') }, '生成 Bates 编号副本并回填')),
        error && h('p', { role: 'alert', 'data-cases-bates-error': '1', style: { color: color.danger } }, error),
        result && h('div', { 'data-cases-bates-result': '1' },
          h('p', null, '状态 ' + result.status + ' · 逐页清单 ' + ((result.items || []).length) + ' 项'),
          (result.documents || []).map((doc, index) => h('p', { key: index, style: { color: color.muted } }, (doc.sourceFid || '') + ' · ' + (doc.ok ? '成功' : '失败') + ' · ' + (doc.firstBates || '-') + '–' + (doc.lastBates || '-') + (doc.error ? ' · ' + doc.error.message : '')))),
        result && lists.length > 0 && h('div', { 'data-cases-bates-backfill': '1' },
          h('strong', null, '证据清单编号列回填（Bates 号按 ev_ID + revision + 源页回原证据；不冒称材料唯一 ID）'),
          lists.map(list => h('div', { key: list.id },
            h('p', { style: { color: color.muted } }, '证据清单' + list.kind + ' · 版本 ' + list.revision),
            (list.items || []).map(item => h('p', { key: item.id, 'data-bates-backfill-row': item.id },
              '编号 ' + item.bates_start + ' · ' + item.title + ' · ev_ID ' + item.material_fid + ' · r' + item.revision + ' · 材料页 ' + item.page_start + '–' + item.page_end + ' → Bates ' + (batesForEvidence(item.material_fid, item.revision) || '（未生成本清单项）'))))))))
  }

  // P09-W06：关系与全景区块（整案全景跨卷时间线+人员网络、案件间链接、对象类型化边、主体合并候选）。
  function RelationsPanoramaSection({ caseId, api }) {
    const [data, setData] = useState(null), [links, setLinks] = useState([]), [view, setView] = useState('timeline')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false), [locator, setLocator] = useState(null), [mergeOpen, setMergeOpen] = useState(''), [notice, setNotice] = useState('')
    const load = async () => {
      setBusy(true); setError('')
      try {
        const [pano, linkResult] = await Promise.all([api('/relations/all?caseId=' + encodeURIComponent(caseId)), api('/relations/case-links?caseId=' + encodeURIComponent(caseId))])
        setData(pano); setLinks(linkResult.links || [])
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    useEffect(() => { load() }, [caseId])
    const decideMerge = async (candidate, decision) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const marker = JSON.stringify({ subject_merge_decision: { nameKey: candidate.nameKey, decision, entityIds: candidate.entities.map((e) => e.clientId), actor: 'ui' } })
        await api('/notes/create', { notebookId: 'nb_' + caseId, caseId, title: '主体合并决定 ' + (decision === 'confirmed' ? '确认' : '拒绝') + ' ' + candidate.name,
          contentJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: marker }] }] }) })
        setNotice('已记录主体合并决定（' + (decision === 'confirmed' ? '确认合并' : '拒绝合并') + '）：原记录与 ID 保留')
        await load()
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const locate = (ref) => setLocator(ref)
    if (!data && !error) return h('section', { 'data-relations-panorama': true, 'aria-label': '关系与全景', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } }, h('h3', null, '关系与全景'), h('p', { style: { color: 'var(--ds-text-muted)' } }, '正在读取关系与全景…'))
    return h('section', { 'data-relations-panorama': true, 'aria-label': '关系与全景', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
        h('h3', { style: { margin: 0, fontSize: 14 } }, '关系与全景'),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('button', { type: 'button', disabled: busy, onClick: () => setView('timeline'), 'aria-pressed': view === 'timeline' }, '跨卷时间线'),
          h('button', { type: 'button', disabled: busy, onClick: () => setView('people'), 'aria-pressed': view === 'people' }, '人员网络'),
          h('button', { type: 'button', disabled: busy, onClick: load }, '刷新'))),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger, #c00)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      data && h(React.Fragment, null,
        view === 'timeline' && h('div', { 'data-panorama-timeline': true },
          h('p', { style: { color: 'var(--ds-text-muted)' } }, '时间线条目 ' + data.timelineMeta.total + '（有日期 ' + data.timelineMeta.dated + ' / 日期未知 ' + data.timelineMeta.unknown_date + '；未知日期不补造）'),
          data.timeline.length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '本案尚无事实底稿条目。'),
          data.timeline.map((item) => h('div', { key: item.fid, 'data-timeline-fact': item.fid, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0' } },
            h('div', null, h('strong', null, item.date || '日期未知'), ' · ' + item.title, ' · 依据 ' + item.basis + (item.status === 'pending' ? '（待核）' : '')),
            item.text && h('p', { style: { color: 'var(--ds-text-muted)', margin: '4px 0' } }, item.text.slice(0, 200)),
            item.sourceRefs.map((source, index) => h('button', { key: index, type: 'button', onClick: () => locate({ ...source, factFid: item.fid }) }, '回查原段 ' + (source.locator || source.documentId)))))),
        view === 'people' && h('div', { 'data-panorama-people': true },
          h('p', { style: { color: 'var(--ds-text-muted)' } }, '人员节点 ' + data.people.nodes.length + ' · 边 ' + data.people.edges.length),
          data.people.nodes.map((node) => h('span', { key: node.id, 'data-people-node': node.id, style: { display: 'inline-block', border: '1px solid var(--ds-border)', borderRadius: 4, padding: '2px 6px', margin: 3 } }, node.label + (node.merged ? '（已确认合组）' : ''))),
          data.people.edges.map((edge, index) => h('div', { key: index, 'data-people-edge': edge.type, style: { borderTop: '1px solid var(--ds-border)', padding: '4px 0' } },
            edge.source + ' —[' + edge.label + ']→ ' + edge.target + (edge.status === 'pending' ? '（待核，未确认）' : ''),
            edge.sourceRef && h('button', { type: 'button', style: { marginLeft: 8 }, onClick: () => locate(edge.sourceRef) }, '回查原登记')))),
        h('h4', null, '案件间链接（' + links.length + '）'),
        links.length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '暂无案件间链接。'),
        links.map((link) => h('div', { key: link.id, 'data-case-link': link.id }, (link.label || '案件关联') + '：' + link.caseA + ' ↔ ' + link.caseB + '（' + link.basis + '）')),
        h('h4', null, '对象类型化边（' + ((data.typedEdges || []).length) + '）'),
        (data.typedEdges || []).map((edge) => h('div', { key: edge.id, 'data-typed-edge': edge.id }, edge.source + ' —[' + edge.label + (edge.direction === 'incoming' ? '·反向' : '') + ']→ ' + edge.target + (edge.stale ? '（源已升版，旧引用待重核）' : ''))),
        h('h4', null, '主体合并候选（同名不同 ID 不自动合并）'),
        (data.mergeCandidates || []).length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '无同名异人候选。'),
        (data.mergeCandidates || []).map((candidate) => h('div', { key: candidate.nameKey, 'data-merge-candidate': candidate.nameKey, style: { borderTop: '1px solid var(--ds-border)', padding: '6px 0' } },
          h('strong', null, candidate.name), ' · ' + candidate.entities.length + ' 个同名主体 · 状态 ' + candidate.status,
          h('button', { type: 'button', onClick: () => setMergeOpen(mergeOpen === candidate.nameKey ? '' : candidate.nameKey) }, '显示差异'),
          candidate.status === 'pending' && h('button', { type: 'button', disabled: busy, onClick: () => decideMerge(candidate, 'confirmed') }, '确认合并'),
          candidate.status === 'pending' && h('button', { type: 'button', disabled: busy, onClick: () => decideMerge(candidate, 'rejected') }, '拒绝合并'),
          mergeOpen === candidate.nameKey && h('div', { 'data-merge-diff': true, style: { marginTop: 4 } },
            candidate.entities.map((entity) => h('div', { key: entity.id }, entity.id + ' · ' + entity.name + ' · ' + entity.clientId))))),
        locator && h('div', { 'data-relations-locator': true, role: 'region', 'aria-label': '回查原段', style: { marginTop: 10, border: '1px solid var(--ds-border)', borderRadius: 4, padding: 8 } },
          h('strong', null, '回查原段 '), h('code', null, JSON.stringify(locator)),
          h('button', { type: 'button', style: { marginLeft: 8 }, onClick: () => setLocator(null) }, '关闭原段'))))
  }

  function CaseApplication({ navigationTarget,onNavigateApplication,activeThreadId,onSelectThread,onAskAgent,pendingIntent,ackApplicationIntent,runApplicationIntent,hasPage,hasActiveInterview } = {}) {
    const [rows, setRows] = useState([]), [procedures, setProcedures] = useState({})
    const [query, setQuery] = useState(''), [status, setStatus] = useState('')
    const [courtFilter,setCourtFilter]=useState(''),[roleFilter,setRoleFilter]=useState('')
    const [selected, setSelected] = useState(null), [form, setForm] = useState(null)
    const [tab, setTab] = useState('nodes'), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(true)
    const [parties, setParties] = useState([]), [evidence, setEvidence] = useState([])
    const [note, setNote] = useState(''), [source, setSource] = useState(''), [nodeName, setNodeName] = useState('')
    const [conflictCheck,setConflictCheck]=useState(null)
    const [links,setLinks]=useState(null),[nodeEditing,setNodeEditing]=useState(null)
    // P13-W17：回收站视图、当事人行内编辑、笔记版本与材料面板、利冲详情展开
    const [trashRows,setTrashRows]=useState(null),[editingParty,setEditingParty]=useState(null)
    const [noteExtras,setNoteExtras]=useState({}),[notePanel,setNotePanel]=useState(null),[noteBody,setNoteBody]=useState(''),[noteMaterial,setNoteMaterial]=useState('')
    const [conflictOpenId,setConflictOpenId]=useState(null),[conflictDetail,setConflictDetail]=useState(null)
    // P08-W06（A0536）：日程复查区块状态（coverage 读面结果与声明编辑态）
    const [coverage,setCoverage]=useState(null),[coverageForm,setCoverageForm]=useState(null),[waiverOpen,setWaiverOpen]=useState(false),[waiverText,setWaiverText]=useState('')
    const [analysisFocus,setAnalysisFocus]=useState(0)
    // P13-W51（U0053/K0485）：来源回跳目标（evidenceId/page/blockId/标注）与证据确认身份态
    const [evidenceFocus,setEvidenceFocus]=useState(null)
    // P13-W21（K0475）：快捷搜索浮层开关（右上搜索按钮或 Ctrl+K 打开）。
    const [quickOpen,setQuickOpen]=useState(false)
    // P13-W11（K0078/K0079）：材料拖放导入回执与移动到目标子目录状态。
    const [importReceipts,setImportReceipts]=useState([]),[moveTargets,setMoveTargets]=useState({})
    const viewRequest=useRef(0),navigationRef=useRef(navigationTarget),runRequest=useRef(0);navigationRef.current=navigationTarget
    const superseded=()=>Object.assign(new Error('案件视图已切换'),{code:'view_superseded'})
    const caseRequest=async(path,body)=>{const intent=navigationTarget;if(navigationRef.current!==intent)throw superseded();const value=await api(path,body);if(navigationRef.current!==intent)throw superseded();return value}
    useEffect(()=>{
      const onShortcut=(event)=>{if((event.ctrlKey||event.metaKey)&&String(event.key||'').toLowerCase()==='k'){event.preventDefault?.();setQuickOpen(true)}}
      if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('keydown',onShortcut)
      return ()=>{if(typeof window!=='undefined'&&window.removeEventListener)window.removeEventListener('keydown',onShortcut)}
    },[])
    const targetNodeRef = useRef(null)
    const targetEvidenceRef=useRef(null)
    const [filters,setFilters]=useState({sort:'updated',order:'desc',asOf:new Date().toLocaleDateString('sv-SE')})
    const [applied,setApplied]=useState(null),[receipts,setReceipts]=useState([]),[localNode,setLocalNode]=useState('')
    // P12-W07：列表分页（pageSize=20）与回收站开关
    const [page,setPage]=useState(1),[total,setTotal]=useState(0),[trashMode,setTrashMode]=useState(false)
    const listSeq=useRef(0)
    const filterCases=next=>{
      viewRequest.current++;setSelected(null);setForm(null);setTrashRows(null);setLinks(null);setQuery('');setStatus('');setCourtFilter('');setRoleFilter('')
      setFilters({sort:filters.sort,order:filters.order,asOf:filters.asOf,...next})
    }
    const targetNodeId = localNode || (selected?.case.id === navigationTarget?.caseId ? navigationTarget?.sourceId || '' : '')
    const activeEvidenceFocus = evidenceFocus && evidenceFocus.caseId === selected?.case.id ? evidenceFocus : null
    useEffect(() => { if (targetNodeId) targetNodeRef.current?.scrollIntoView({ block: 'center' }) }, [targetNodeId, selected?.case.id])
    useEffect(()=>{if(targetNodeId||activeEvidenceFocus?.evidenceId){try{targetEvidenceRef.current?.scrollIntoView({block:'center'})}catch{/* jsdom/无滚动环境 */}}},[targetNodeId,activeEvidenceFocus?.evidenceId,selected?.case.id,tab])
    const refresh = async () => {
      const seq=++listSeq.current
      const params={...filters,page:String(page),pageSize:'20',...(query?{q:query}:{}),...(status?{status}:{}),...(courtFilter?{court:courtFilter}:{}),...(roleFilter?{our_role:roleFilter}:{}),...(trashMode?{lifecycle:'trash'}:{})}
      const result=await api('/workbench/cases?'+new URLSearchParams(params))
      if(seq===listSeq.current){setRows(result.cases);setApplied(result.applied);setTotal(typeof result.total==='number'?result.total:result.cases.length)}
    }
    useEffect(()=>{setPage(1)},[query,status,courtFilter,roleFilter,trashMode,filters])
    useEffect(()=>{
      let active=true
      setRows([]);setApplied(null)
      Promise.all([api('/workbench/meta'),refresh()]).then(([meta])=>{
        if(active){setProcedures(meta.procedures);setBusy(false)}
      }).catch(e=>{if(active){setError(e.message);setBusy(false)}})
      return ()=>{active=false;listSeq.current++}
    },[filters,page,trashMode,query,status,courtFilter,roleFilter])
    const run = async (fn) => {
      const intent=navigationTarget,runId=++runRequest.current;setBusy(true); setError(''); setNotice('');setConflictCheck(null)
      try { await fn() } catch (e) { if(e.code!=='view_superseded'&&navigationRef.current===intent&&runId===runRequest.current){setError(e.message);setConflictCheck(e.payload?.check||null)} } finally { if(navigationRef.current===intent&&runId===runRequest.current)setBusy(false) }
    }
    const open = async (id, nodeId) => {
      if(navigationRef.current!==navigationTarget)throw superseded()
      const seq=++viewRequest.current
      setLocalNode(nodeId||'');setReceipts([]);setSource('')
      if(selected?.case.id!==id){setSelected(null);setEvidence([])}
      setForm(null)
      setLinks(null);setNodeEditing(null)
      setEditingParty(null);setNotePanel(null);setConflictOpenId(null);setConflictDetail(null)
      setCoverage(null);setCoverageForm(null);setWaiverOpen(false);setEvidenceFocus(null)
      // P13-W17：/cases/detail 聚合提供本案利冲检索登记数组（K0339 读面），不新增服务端语义。
      const [detail, files, aggregate] = await Promise.all([caseRequest('/workbench/case?id=' + encodeURIComponent(id)), caseRequest('/evidence?caseId=' + encodeURIComponent(id)).catch(async error=>{
        if(seq!==viewRequest.current||error.code==='view_superseded')throw superseded()
        if([401,403,404].includes(error.status)){setSelected(null);setEvidence([])}
        try{await caseRequest('/materials/read-error',{caseId:id,area:'evidence'})}
        catch(audit){throw new Error('证据读取失败，错误记录未写入。'+audit.message)}
        throw new Error('证据读取失败，请重新载入。'+error.message)
      }), caseRequest('/cases/detail?id=' + encodeURIComponent(id))])
      if(seq!==viewRequest.current)throw superseded()
      const actualFiles=files.items||files.evidence||[],isNode=nodeId&&detail.nodes.some(node=>node.id===nodeId&&node.caseId===id),isEvidence=nodeId&&actualFiles.some(file=>file.id===nodeId&&file.caseId===id)
      if(nodeId&&!isNode&&!isEvidence)throw new Error('定位节点或材料不属于该案件或已移除，请从来源复核。')
      const closure=['closed','archived'].includes(detail.case.case_status)||detail.case.closureFee?.id?await caseRequest('/workbench/closure-fee?id='+encodeURIComponent(id)):null
      if(seq!==viewRequest.current)throw superseded()
      setSelected({...detail,closure,conflicts:aggregate?.conflicts||[]}); setParties(detail.parties); setEvidence(aggregate.evidence||actualFiles); setForm(null)
      const associated=await caseRequest('/workbench/links?caseId='+encodeURIComponent(id));if(seq!==viewRequest.current)throw superseded();setLinks(associated)
      // P08-W06（A0536）：日程覆盖读面（unavailable 时不判缺失，区块如实显示）。
      caseRequest('/workbench/calendar-coverage?caseIds='+encodeURIComponent(id)).then(value=>{if(seq===viewRequest.current)setCoverage(value.coverage?.[0]||null)}).catch(e=>{if(seq===viewRequest.current)setCoverage({unavailable:true,reason:e.message})})
      // P13-W17 K0173：打开详情时对每条笔记读 /notes/item（正文/版本/材料/主档 revision）。
      const noteItems = await Promise.all(detail.notes.map((n) => caseRequest('/notes/item?id=' + encodeURIComponent(n.id)).then((row) => [n.id, row]).catch(() => [n.id, null])))
      if(seq!==viewRequest.current)throw superseded()
      setNoteExtras(Object.fromEntries(noteItems.filter((pair) => pair[1])))
      if(nodeId)setTab(isNode?'nodes':'evidence')
    }
    useEffect(() => { const id = navigationTarget?.caseId || navigationTarget?.sourceId; if (id && !pendingIntent) run(async () => { await open(id, navigationTarget?.caseId ? navigationTarget?.sourceId : undefined); if (typeof navigationTarget?.view === 'string' && navigationTarget.view) setTab(navigationTarget.view) }) }, [navigationTarget])
    useEffect(() => {
      if (!pendingIntent) return
      runApplicationIntent?.(pendingIntent, () => {
        const { id, kind, payload } = pendingIntent
        void run(async () => {
          try {
            if(kind==='filterCases'){
              filterCases({dueWindow:payload.dueWindow||'',month:payload.month||'',monthField:payload.monthField||'',asOf:payload.asOf})
              return
            }
            if (kind !== 'checkCitations') throw new Error('案件页不支持此动作')
            if (typeof payload.caseId !== 'string' || !payload.caseId) throw new Error('缺少案件编号')
            await open(payload.caseId, payload.sourceId)
            setTab('evidence')
            setNotice('已打开本案材料。请选择文书进入引文核对。')
          } finally { ackApplicationIntent?.(id) }
        })
      })
    }, [pendingIntent])
    useEffect(()=>{if(navigationTarget?.filters){setFilters(f=>({sort:f.sort,order:f.order,asOf:f.asOf}));viewRequest.current++;if(runRequest.current>0){runRequest.current++;setBusy(false)}setLinks(null);setNodeEditing(null);setCourtFilter(typeof navigationTarget.filters.court==='string'?navigationTarget.filters.court:'');setRoleFilter(typeof navigationTarget.filters.ourRole==='string'?navigationTarget.filters.ourRole:'');setQuery('');setStatus('');setSelected(null);setForm(null);setError('')}},[navigationTarget])
    const registerFiles=paths=>run(async()=>{
      const id=selected.case.id,seq=viewRequest.current,results=[]
      for(const fromPath of paths){
        if(viewRequest.current!==seq)throw superseded()
        try{
          const row=await caseRequest('/evidence',{caseId:id,fromPath,name:fromPath.split(/[\\/]/).at(-1)})
          results.push({fromPath,row})
        }catch(e){if(e.code==='view_superseded')throw e;results.push({fromPath,error:e.message})}
      }
      if(viewRequest.current!==seq)throw superseded()
      setEvidence(old=>[...results.filter(x=>x.row).map(x=>x.row),...old])
      setReceipts(old=>[...results,...old.filter(r=>!paths.includes(r.fromPath))]);setSource('')
    })
    // P12-W18 (A0440): 署名律师档案选择器（只读取 GET /profile/profiles；选中后冻结 profileId + 署名快照，不改 party/opponent/our_role 或账号 principal）
    const [lawyerProfiles, setLawyerProfiles] = useState([])
    useEffect(() => {
      if (!form) return
      const req = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
      if (!req) return
      req('/v1/dsh/plugin-api/api/juscite-workspace/profile/profiles', 'GET').then(res => {
        if (!res?.ok) return
        const data = JSON.parse(res.body)
        const active = (data.profiles || []).filter(p => p.active !== false)
        setLawyerProfiles(active)
        if (!form.id && !form.profileId && data.defaultProfileId) {
          const def = active.find(p => p.id === data.defaultProfileId)
          if (def) setForm(prev => prev && !prev.profileId ? { ...prev, profileId: def.id, profileSnapshot: { profileId: def.id, revision: def.revision, name: def.name, role: def.role, firm: def.firm, license: def.license } } : prev)
        }
      }).catch(() => {})
    }, [Boolean(form)])
    const save = () => run(async () => {
      if(form.id&&['closed','archived'].includes(form.case_status)){
        const seq=viewRequest.current,report=await caseRequest('/workbench/closure-preflight?id='+encodeURIComponent(form.id))
        if(seq!==viewRequest.current||report.caseId!==form.id)throw superseded()
        const lines=Object.entries({tasks:'待办',deadlines:'期限',hearings:'庭期',fees:'费用',mail:'未读邮件'}).map(([key,label])=>{
          const check=report.checks[key]
          return label+' · '+(check.available?check.total+' 项\n'+check.items.map(r=>(r.overdue?'逾期 ':'')+r.id+' '+(r.title||'')).join('\n'):'未核：'+check.reason)
        })
        if(form.agency_fee==='')lines.push('约定代理费尚未确认，不自动入账。')
        if(!window.confirm(['结案预检',...lines,report.scope,'确认保存？'].join('\n')))return
      }
      // P13-W17 K0171：新建时填写了「首条办案笔记」→ 改走 /cases/bundle 一次建齐
      //（标题+委托方/对方两方当事人+首条笔记）；其余保存路径不变。
      if (!form.id && (form.firstNote || '').trim()) {
        const bundled = await caseRequest('/cases/bundle', { title: form.title, party: form.party, opponent: form.opponent, firstNote: form.firstNote })
        await refresh(); await open(bundled.case.id); setNotice('案件已建档（含首条办案笔记）')
        return
      }
      const result = await caseRequest('/workbench/save', { ...form, amount_cents: centsOf(form.amount), agency_fee_cents: form.agency_fee === '' ? '' : centsTextOf(form.agency_fee, '代理费'), ...(form.id ? { expectedRevision: form.revision } : {}) })
      await refresh(); await open(result.case.id); setNotice('案件已保存')
    })
    const navigateCaseLink=(page,target)=>{if(!onNavigateApplication?.(page,target))setError('关联应用入口暂不可用，请刷新应用入口。')}
    /* P13-W51（U0053）：阅卷/分析意见行来源回跳——重读当前案证据面后同案定位到具体材料行；
       块记录在→「第 N 页·块 M」、块删→「第 N 页（仅页级）」、材料失/异案→报错零跳转；
       切案由 viewRequest 序号丢弃迟到响应（不误跳他案）。 */
    const locateOpinionSource=(opinion)=>{
      const caseId=selected?.case.id
      if(!caseId)return
      const seq=viewRequest.current
      void (async()=>{
        try{
          const outcome=await locateOpinionSourceTarget({ caseId, opinion, isCurrent:()=>seq===viewRequest.current, loadEvidence:(id)=>caseRequest('/evidence?caseId='+encodeURIComponent(id)) })
          if(outcome.reason==='superseded'||seq!==viewRequest.current)return
          if(!outcome.ok){setEvidenceFocus(null);setError(outcome.error||'来源材料不在本案/已失，未跳转');return}
          setEvidence(outcome.evidence)
          setError('')
          setEvidenceFocus(outcome.target)
          setTab('evidence')
        }catch(failure){if(seq===viewRequest.current)setError(failure.message)}
      })()
    }
    /* P15-W02「用于本会话」：先经现 GET /workbench/case 核实案件存在，再 POST
       /api/juscite-memory/thread/bind 绑定当前线程；失败具名提示不静默、不写绑定。 */
    const [memoryBindBusy,setMemoryBindBusy]=useState(false)
    const [memoryBindNotice,setMemoryBindNotice]=useState('')
    const bindMemoryForSession=()=>{
      if(!selected?.case?.id)return
      if(!activeThreadId){setMemoryBindNotice('');setError('当前没有进行中的会话线程，无法绑定记忆。');return}
      setMemoryBindBusy(true);setError('');setNotice('');setMemoryBindNotice('')
      const runBind=async()=>{
        await api('/workbench/case?id=' + encodeURIComponent(selected.case.id))
        const response=await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-memory/thread/bind','POST',JSON.stringify({threadId:activeThreadId,caseId:selected.case.id}))
        let result;try{result=JSON.parse(response.body||'{}')}catch{result={}}
        if(!response.ok)throw new Error(typeof result.error==='string'?result.error:(result.error?.message||result.message||'记忆绑定未完成'))
        return result
      }
      runBind().then((result)=>{setMemoryBindBusy(false);setMemoryBindNotice('已绑定当前会话到本案（绑定版本 '+(result.bindingRevision??'')+'）；新线程将召回本案背景。')}).catch((e)=>{setMemoryBindBusy(false);setError(e.message)})
    }
    const commitNodeState=(node,status)=>run(async()=>{const result=await caseRequest('/workbench/node-state',{caseId:selected.case.id,nodeId:node.id,status,expectedRevision:selected.case.revision});await open(selected.case.id);setNotice(result.partial?.task||(result.taskSync?.reason==='manual_state_preserved'?'节点状态已保存；关联待办保持用户手动状态。':'节点状态已保存，法律期限状态独立保留。'))})
    const moveNode=(node,move)=>run(async()=>{await caseRequest('/workbench/node',{caseId:selected.case.id,nodeId:node.id,expectedRevision:selected.case.revision,move});await open(selected.case.id);setNotice('节点顺序已保存。')})
    const field = (label, key, type = 'text', required = false) => h('label', { style: { display: 'grid', gap: 5 } },
      h('span', null, label, required ? ' *' : ''), h('input', { type, required, value: form[key] || '', style: control, onChange: (e) => { if(key==='opponent'){setConflictCheck(null);setError('')}setForm({ ...form, [key]: e.target.value, ...(key === 'opponent' ? { conflictReviewed: false, conflictReason: '' } : {}) }) } }))
    const selectField = (label, key, values) => h('label', { style: { display: 'grid', gap: 5 } }, h('span', null, label),
      h('select', { 'aria-label':label,style: control, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, Object.entries(values).map(([value, text]) => h('option', { key: value, value }, text))))
    const visible = rows.filter((r) => (!status || r.case_status === status) && (!courtFilter||r.court===courtFilter) && (!roleFilter||r.our_role===roleFilter) && (!query || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase()))))
    const listTotal = total || rows.length, totalPages = Math.max(1, Math.ceil(listTotal / 20))
    const th = (text) => h('th', { key: text, style: { textAlign: 'left', padding: 10, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)
    const td = (content, props = {}) => h('td', { style: { padding: 10, borderBottom: `1px solid ${color.border}` }, ...props }, content)
    return h('section', { 'data-cases-workbench': true, style: { padding: 24, color: color.text, height: '100%', overflow: 'auto', background: color.background, fontSize: 13 } },
      h('header', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20 } },
        h('div', null, h('h1', { style: { margin: '0 0 5px', fontSize: 22, fontWeight: 600 } }, '案件'), h('span', { style: { color: color.muted } }, `${visible.length} 件${visible.length!==rows.length?` / 全部 ${rows.length} 件`:""} · 本机保存`)),
        h('div', { style: { display: 'flex', gap: 8 } }, button('快捷搜索', () => setQuickOpen(true), false, { 'data-open-quick-search': true, 'aria-label': '快捷搜索案件' }), button('刷新', () => run(async()=>{await refresh();if(selected&&!form)await open(selected.case.id)}), busy), button('新建案件', () => { setForm(fresh()); setConflictCheck(null);setError(''); setNotice('') }, busy))),
      // P13-W21（G026/A0617）：顶栏一次挂载意图建议条；快捷搜索浮层（Ctrl+K/按钮打开，Esc 还焦点）。
      h('div', { 'data-intent-bar-mount': true },
        h(IntentSuggestBar, { api, caseId: selected?.case?.id || navigationTarget?.caseId || '', hasActiveInterview: hasActiveInterview === true, hasPage, onNavigateApplication, onError: (message) => setError(message) })),
      h(QuickSearchPanel, { open: quickOpen, onClose: () => setQuickOpen(false), api, onOpen: (id) => { setQuickOpen(false); run(() => open(id)) } }),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 12 } }, error),
      notice && h('div', { role: 'status', style: { marginBottom: 12 } }, notice),
      h(AnalysisTools,{refresh}),
      h(AccessPanel,{caseId:selected?.case.id,refresh}),
      h(WallsPanel,{key:selected?.case.id||'outside',caseId:selected?.case.id,refresh:async()=>{setSelected(null);await refresh()}}),
      conflictCheck&&h(ConflictFindings,{check:conflictCheck}),
      form ? h('form', { onSubmit: (e) => { e.preventDefault(); save() }, style: { maxWidth: 820 } },
        h('h2', { style: { fontSize: 17 } }, form.id ? '编辑案件' : '新建案件'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 } },
          field('案名', 'title', 'text', true), field('委托人', 'party', 'text', true), field('案号', 'caseNo'), field('承办人', 'owner'),
          selectField('程序', 'case_type', procedures), field('程序代字', 'procedure_code'), field('案由', 'cause'), field('受理机关', 'court'), field('我方角色', 'our_role', 'text', true),
          field('对方主体', 'opponent'), field('标的额（元）', 'amount', 'text', true), field('约定案件代理费（元，可留空）', 'agency_fee'), field('收案日期', 'opened_on', 'date'),
          selectField('状态', 'case_status', statusNames), field('结案日期', 'closed_on', 'date'),
          h('label', { style: { display: 'grid', gap: 5 } }, '署名律师档案（不改委托人/对方主体）',
            h('select', {
              'aria-label': '署名律师档案',
              style: control,
              value: form.profileId || '',
              onChange: e => {
                const picked = lawyerProfiles.find(p => p.id === e.target.value)
                setForm({
                  ...form,
                  profileId: picked ? picked.id : '',
                  profileSnapshot: picked ? { profileId: picked.id, revision: picked.revision, name: picked.name, role: picked.role, firm: picked.firm, license: picked.license } : null,
                })
              },
            },
            h('option', { value: '' }, '未指定（保持手工填写）'),
            lawyerProfiles.map(p => h('option', { key: p.id, value: p.id }, `${p.name}（${p.role}${p.license ? ' · ' + p.license : ''}）`))))),
        h('p', { style: { color: color.muted, lineHeight: 1.7 } }, '标的额需人工确认，非财产标的请明确填0。草稿可保留其余未齐信息。标记在办前进行冲突检查；23个工作节点用于安排工作，期限须结合具体材料和适用规则另行确认。'),
        h('label', { style: { display: 'block', margin: '12px 0' } }, h('input', { type: 'checkbox', checked: form.conflictReviewed, onChange: (e) => setForm({ ...form, conflictReviewed: e.target.checked }) }), ' 我已对命中线索完成专业复核，允许收案'),
        form.conflictReviewed && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '专业复核理由', h('textarea', { value: form.conflictReason, style: control, required: true, onChange: (e) => setForm({ ...form, conflictReason: e.target.value }) })),
        !form.id && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '首条办案笔记（可选；填写后本表单按组合建档一次建齐标题、两方与首条笔记）', h('textarea', { 'aria-label': '首条办案笔记', value: form.firstNote, style: { ...control, minHeight: 70 }, onChange: (e) => setForm({ ...form, firstNote: e.target.value }) })),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, busy ? '保存中…' : '保存案件'), button('取消', () => {setForm(null);setConflictCheck(null);setError('')}, busy))) :
      h(React.Fragment, null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
          ...Object.entries({created:'按创建时间',updated:'按更新时间'}).map(([sort,label])=>button(label+(filters.sort===sort?(filters.order==='asc'?' ↑':' ↓'):''),()=>setFilters({...filters,sort,order:filters.sort===sort&&filters.order==='desc'?'asc':'desc'}),busy,{key:sort})),
          (applied?.dueWindow||applied?.month)&&button('清除筛选 · '+(applied.month?applied.month+(applied.monthField==='closed'?'结案':'新收'):({all:'关注节点',overdue:'逾期',today:'今日',next7:'七日内',none:'无日期'})[applied.dueWindow]),()=>filterCases({}),busy),
          h('input',{'aria-label':'按受诉法院精确筛选',placeholder:'受诉法院（精确）',value:courtFilter,onChange:e=>setCourtFilter(e.target.value),style:control}),h('input',{'aria-label':'按我方角色精确筛选',placeholder:'我方角色（精确）',value:roleFilter,onChange:e=>setRoleFilter(e.target.value),style:control}),
          (courtFilter||roleFilter)&&button('清除法院与角色筛选',()=>{setCourtFilter('');setRoleFilter('')},busy),
          h('input', { 'aria-label': '搜索案件', placeholder: '搜索案名、案号、当事人、机关', value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: '1 1 230px' } }),
          h('select', { 'aria-label': '案件状态', style: control, value: status, onChange: (e) => setStatus(e.target.value) }, h('option', { value: '' }, '全部状态'), Object.entries(statusNames).map(([key, label]) => h('option', { key, value: key }, label))),
          button('回收站', () => run(async () => { const value = await caseRequest('/cases/trash'); setTrashRows(value.cases); setError(''); setNotice('') }), busy, { 'data-open-trash': true, 'aria-label': '打开回收站' }),
          h('label', { 'data-trash-toggle': true, style: { display: 'inline-flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: trashMode, onChange: (e) => { setTrashMode(e.target.checked); setPage(1); setTrashRows(null); setError(''); setNotice('') } }), '回收站')),
        !trashRows&&h(AttentionStrip,{key:(selected?.case.id||'all')+filters.asOf+listSeq.current,caseId:selected?.case.id,asOf:filters.asOf,busy,onFilter:filterCases,onJump:row=>{
          if(row.kind==='node')run(()=>open(row.caseId,row.id))
          else if(!onNavigateApplication?.(row.kind==='deadline'?'butler-deadlines':'hearing-calendar',{caseId:row.caseId,sourceId:row.id}))setError('来源入口不可用')
        }}),
        trashRows === null ? h(React.Fragment, null,
        h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ['案名 / 案号', '委托人', '程序 / 机关', '标的额（元）', '命中节点', '状态', '操作'].map(th))),
          h('tbody', null, visible.map((r) => h('tr', { key: r.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, r.title), r.accessRole && h('span', { 'data-case-access-badge': r.accessRole, style: { marginLeft: 6, fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--ds-border)', color: color.muted } }, r.accessInherited ? '继承' : r.accessRole), h('div', { style: { color: color.muted, marginTop: 4 } }, r.caseNo || '尚无案号'))), td(r.party || '待补充'), td(h('div', null, procedures[r.case_type] || '待确认程序', h('div', { style: { color: color.muted } }, r.court))), td(money(r.amount_cents)), td(r.attentionCount), td(statusNames[r.case_status] || '待确认'), td(button('打开', () => run(() => open(r.id)), busy))))))),
        h('div', { 'data-cases-pagination': true, style: { display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0' } },
          button('上一页', () => setPage((p) => Math.max(1, p - 1)), busy || page <= 1, { 'data-page-prev': true }),
          h('span', { 'data-page-info': true }, `页 ${page}／共 ${totalPages} 页（${listTotal} 件）`),
          button('下一页', () => setPage((p) => p + 1), busy || page >= totalPages, { 'data-page-next': true })),
        visible.length === 0 && h('p', { style: { padding: '28px 0', color: color.muted } }, rows.length ? '没有符合条件的案件，调整筛选后重试。' : '还没有案件。点击“新建案件”建立第一份案卷。')) : h('div', { 'data-trash-view': true },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } }, button('返回案件列表', () => setTrashRows(null), busy), h('span', { style: { color: color.muted } }, `回收站 ${trashRows.length} 件（恢复回原状态；彻底删除需先解除来件/案源等关联）`)),
          trashRows.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
            h('thead', null, h('tr', null, ['案名', '删除日期', '删除前状态', '操作'].map(th))),
            h('tbody', null, trashRows.map((row) => h('tr', { key: row.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, row.title), h('div', { style: { color: color.muted, marginTop: 4 } }, row.id))), td(row.deleted_at || ''), td(statusNames[row.deleted_from_status] || row.deleted_from_status || '待确认'), td(h('div', { style: { display: 'flex', gap: 8 } },
              button('恢复', () => run(async () => { await caseRequest('/cases/restore', { id: row.id, expectedRevision: row.revision }); setTrashRows(null); await refresh(); setNotice('案件已从回收站恢复') }), busy),
              button('彻底删除', () => run(async () => { await caseRequest('/cases/purge', { id: row.id }); setTrashRows((rows) => rows.filter((item) => item.id !== row.id)); setNotice('案件已彻底删除') }), busy)))))))) : h('p', { style: { padding: '28px 0', color: color.muted } }, '回收站是空的。')),
        selected && h('article', { style: { marginTop: 24, borderTop: `1px solid ${color.border}`, paddingTop: 18 } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 12 } }, h('h2', { style: { margin: 0, fontSize: 18 } }, selected.case.title), button('编辑', () => setForm({ ...selected.case, amount: money(selected.case.amount_cents), agency_fee: selected.case.agency_fee_cents ? money(selected.case.agency_fee_cents) : '', conflictReviewed: false, conflictReason: '' }), busy)),
          h('p', { style: { color: color.muted } }, `${selected.case.caseNo || '尚无案号'} · ${selected.case.party || '委托人待补充'} · ${selected.case.court || '受理机关待确认'}`),
          h(WorkProducts,{key:selected.case.id,caseId:selected.case.id,api:caseRequest,evidence}),
          h(RelationsPanoramaSection,{key:'relations-'+selected.case.id,caseId:selected.case.id,api}),
          h(renderTelemetrySection, { key: 'telemetry-' + selected.case.id, caseId: selected.case.id, api: caseRequest }),
          h(renderAiReviewList, { key: 'ai-reviews-' + selected.case.id, caseId: selected.case.id, api: caseRequest }),
          /* P13-W23：办理准备九步按钮组 + 分析读面区块（运行时序与上方区块同列；不串跑、零 AI 调用）。 */
          h(PreparationChecklist, { key: 'prep-' + selected.case.id, caseId: selected.case.id, onNavigateApplication, onOpenNotes: () => setTab('notes'), onOpenAnalysis: () => setAnalysisFocus((n) => n + 1) }),
          h(AnalysisOverviewPanel, { key: 'analysis-overview-' + selected.case.id, caseId: selected.case.id, api: caseRequest, onOpenCase: (id) => run(() => open(id)), onLocateSource: locateOpinionSource, focusToken: analysisFocus, eventLimit: 50 }),
          /* P13-W17 K0339 利冲读面：本案检索登记三态分开显示（未登记/待核对/已记录处置）；
             不把 open/resolved 或无命中翻译成已通过或 cleared，不把命中他案 ID 当被核查案归属。
             检索与处置动作仍走现 /conflicts 与 /conflicts/resolve（本区块零服务端改动）。 */
          h('section', { 'data-case-conflicts': true, 'aria-label': '利冲', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
            h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '利冲'),
            (selected.conflicts || []).length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无利冲检索登记（未登记）') : h('ul', { style: { listStyle: 'none', margin: 0, padding: 0 } }, selected.conflicts.map((row) => h('li', { key: row.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
                h('strong', null, row.queryName || '识别码检索'),
                h('span', { 'data-conflict-state': row.status === 'resolved' ? 'resolved' : 'open', style: { color: color.muted } }, row.status === 'resolved' ? '已记录处置' : '待核对'),
                button('查看详情', () => run(async () => { const value = await caseRequest('/conflicts/item?id=' + encodeURIComponent(row.id)); setConflictDetail(value.check); setConflictOpenId(conflictOpenId === row.id ? null : row.id) }), busy)),
              conflictOpenId === row.id && conflictDetail?.id === row.id && h('div', { style: { marginTop: 8 } },
                (conflictDetail.hitDetail?.hits || []).length ? h('ul', null, conflictDetail.hitDetail.hits.map((hit, index) => hit.restricted?h('li',{key:index},'受限命中 · '+hit.classification+' · '+hit.matchedField):h('li', { key: (hit.sourceId || hit.name) + index, style: { margin: '4px 0' } }, `${hit.name} · ${({ BLOCKING: '重点规避', HIGH: '高风险', MEDIUM: '需核实', LOW: '一般提示' })[hit.severity] || hit.severity} · ${hit.reason || ''}${hit.caseTitle ? ' · 命中案件：' + hit.caseTitle : ''}`))) : h('p', { style: { color: color.muted } }, '本次检索未命中已登记的冲突线索。'),
                conflictDetail.hitDetail?.review && h('div', { style: { marginTop: 6 } },
                  h('p', null, '处置结论：' + ({ SAME_SUBJECT: '判断为同一主体，需处理风险', DIFFERENT: '判断为不同主体，记录依据', NEED_INFO: '资料不足，继续核实' }[conflictDetail.hitDetail.review.conclusion] || conflictDetail.hitDetail.review.conclusion)),
                  h('p', null, conflictDetail.hitDetail.review.note),
                  h('p', { style: { color: color.muted } }, '审阅署名：' + conflictDetail.hitDetail.review.reviewer)))))),
            h('div', { style: { marginTop: 10 } }, button('发起检索', () => { if (!onNavigateApplication?.('case-parties', { caseId: selected.case.id })) setError('利冲检索入口暂不可用，请刷新应用入口。') }, busy, { 'data-open-conflict-search': true }))),
          /* P08-W06（A0536）：日程复查区块——coverage 结果（缺失 kind/声明要求/不适用理由）；
             声明按钮经现 /workbench/save 写 required_event_kinds/review_waiver_reason；
             butler 巡检对在办缺口出具待核提醒（findingID=案ID|kind|周键，ref.caseId 定位到案），
             结果为待核安排而非违法缺期，不自动立案。 */
          h('section', { 'data-case-coverage': true, 'aria-label': '日程复查', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
            h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '日程复查'),
            !coverage ? h('p', { style: { color: color.muted } }, '正在读取日程覆盖…') :
            coverage.unavailable ? h('p', { role: 'note', style: { color: color.danger } }, 'schedule 读面不可达（coverage unavailable），本次不判缺失：' + (coverage.reason || '')) :
            h(React.Fragment, null,
              h('p', { style: { color: color.muted } }, `开放登记：期限 ${coverage.open.deadline} · 庭期 ${coverage.open.hearing} · 日程/复查 ${coverage.open.review}。基础缺口=在办案无任何下一次开放日程/复查；声明要求缺口按人工声明另列；不从 23 节点名字自动算期限。`),
              coverage.reviewWaiverReason ? h('p', { 'data-coverage-waiver': true }, '不适用声明：' + coverage.reviewWaiverReason) : null,
              coverage.missing.length ? h('ul', { 'data-coverage-missing': true }, coverage.missing.map((gap) => h('li', { key: gap.kind }, ({ review: '日程/复查', hearing: '庭期', deadline: '期限' })[gap.kind] + (gap.declared ? ' · 声明应有，当前无开放登记（要求缺口）' : ' · 基础缺口（待核安排，非违法缺期）')))) : h('p', { style: { color: color.muted } }, '当前无待核缺口；归档/已结案/明确不适用案件不报缺失。'),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
                button('声明应有复查/庭期/期限', () => { setCoverageForm({ review: coverage.declaredKinds.includes('review'), hearing: coverage.declaredKinds.includes('hearing'), deadline: coverage.declaredKinds.includes('deadline') }); setWaiverOpen(false) }, busy, { 'data-coverage-declare': true }),
                button('声明不适用', () => { setWaiverOpen(true); setCoverageForm(null) }, busy, { 'data-coverage-waiver-open': true }),
                (coverageForm || waiverOpen) && button('取消声明编辑', () => { setCoverageForm(null); setWaiverOpen(false) }, busy)),
              coverageForm && h('form', { 'aria-label': '声明应有节点', onSubmit: (e) => { e.preventDefault(); run(async () => {
                const kinds = ['review', 'hearing', 'deadline'].filter((kind) => coverageForm[kind])
                const result = await caseRequest('/workbench/save', { ...selected.case, required_event_kinds: kinds.join(','), expectedRevision: selected.case.revision })
                await open(result.case.id); setCoverageForm(null); setNotice('声明已保存；下次巡检按声明 kind 另列要求缺口。')
              }) } },
                ['review', 'hearing', 'deadline'].map((kind) => h('label', { key: kind, style: { display: 'inline-flex', gap: 6, alignItems: 'center', marginRight: 12 } },
                  h('input', { type: 'checkbox', checked: coverageForm[kind], onChange: (e) => setCoverageForm({ ...coverageForm, [kind]: e.target.checked }) }), ({ review: '复查/日程', hearing: '庭期', deadline: '期限' })[kind] + '（人工声明，非自动推算）')),
                h('div', { style: { marginTop: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存声明'))),
              waiverOpen && h('form', { 'aria-label': '声明不适用', onSubmit: (e) => { e.preventDefault(); run(async () => {
                if (!waiverText.trim()) throw new Error('请填写不适用理由（如实记录，不判违法缺期）')
                const result = await caseRequest('/workbench/save', { ...selected.case, review_waiver_reason: waiverText, expectedRevision: selected.case.revision })
                await open(result.case.id); setWaiverOpen(false); setWaiverText(''); setNotice('不适用声明已保存；本案日程/复查基础缺口不再外显。')
              }) } },
                h('textarea', { required: true, 'aria-label': '不适用理由', value: waiverText, style: { ...control, minHeight: 60, width: '100%' }, onChange: (e) => setWaiverText(e.target.value) }),
                h('div', { style: { marginTop: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存不适用声明'))))),
          h(AssistantActionBar, { key: 'case-ai-' + selected.case.id, api, onAskAgent,
            source: { kind: 'case', id: selected.case.id, revision: selected.case.revision, title: selected.case.title },
            revision: selected.case.revision, modelCapabilities: { vision: false, modelConfigured: true }, threadId: activeThreadId,
            onApply: async preview => {
              if (preview.sourceId !== selected.case.id) throw new Error('来源已切换，未应用')
              if (Number(preview.revision) !== Number(selected.case.revision)) throw new Error('版本冲突：当前 r' + selected.case.revision + '，预览基于 r' + preview.revision + '；未覆盖')
              const candidate = preview.candidate && typeof preview.candidate === 'object' ? preview.candidate : {}
              const text = typeof preview.text === 'string' ? preview.text.trim() : ''
              const notes = typeof candidate.notes === 'string' ? candidate.notes : (text ? ((selected.case.notes ? selected.case.notes + '\n' : '') + text) : null)
              if (notes === null) throw new Error('预览没有可应用的字段候选（仅预览，未写入）')
              const saved = await caseRequest('/workbench/save', { ...selected.case, notes, expectedRevision: preview.revision })
              await open(selected.case.id)
              return saved
            } }),
          h('section', { 'aria-label': '同案动作', 'data-case-actions': true, style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '10px 0 4px' } },
            h('strong', { style: { width: '100%', fontSize: 13 } }, '同案动作'),
            /* K0099 七路逐路归位：files=证据材料（本页）、tasks=关联待办（现成）、
               documents=docs 文书、contracts=合同审查（非诉与顾问）；analysis/
               prosecution/cross-exam=阅卷/举证/质证动作，对应包就绪后才接真实入口，
               当前点击给具名提示。透传 caseId（可用时带 sourceId），返回案卷目标。 */
            CASE_ACTION_ROUTES.map(([key, label, page, ready]) => button(label, () => {
              if (!ready) { setNotice(`${label}动作尚未就绪：由本组后续施工包接线，当前不可用。`); return }
              if (!onNavigateApplication?.(page, { caseId: selected.case.id, ...(key === 'files' ? { view: 'evidence' } : {}) })) setError(`${label}入口暂不可用，请刷新应用入口。`)
              else setNotice(`${label}已打开（案卷目标 ${selected.case.id}）。`)
            }, busy, { key, 'data-case-action': key, 'data-case-action-ready': ready ? 'true' : 'false', 'aria-label': '同案动作 ' + label }),
            /* P08-W02（K0040）：本案日程入口——先开庭日历，再原期限页办案日程子面
               （view=case-schedule）；两处都不可用才显示 error。不新建日程 tab、
               不注册新 sidebar key。 */
            button('本案日程', () => {
              if (onNavigateApplication?.('hearing-calendar', { caseId: selected.case.id })) { setNotice('已打开本案庭期日历（案卷目标 ' + selected.case.id + '）。'); return }
              if (onNavigateApplication?.('butler-deadlines', { caseId: selected.case.id, view: 'case-schedule' })) { setNotice('已打开本案办案日程（案卷目标 ' + selected.case.id + '）。'); return }
              setError('本案日程入口暂不可用，请刷新应用入口。')
            }, busy, { key: 'case-schedule-entry', 'data-case-action': 'case-schedule', 'aria-label': '同案动作 本案日程' }),
            /* P13-W175（K0465）：『办案日程』直达入口——跳期限页并带
               view=case-schedule&caseId=<本案id>（现跨页导航通道；P08-W02 的
               『本案日程』日历优先入口保留不动，本按钮直达办案日程子面）。 */
            button('办案日程', () => {
              if (onNavigateApplication?.('butler-deadlines', { caseId: selected.case.id, view: 'case-schedule' })) { setNotice('已打开本案办案日程（案卷目标 ' + selected.case.id + '）。'); return }
              setError('办案日程入口暂不可用，请刷新应用入口。')
            }, busy, { key: 'case-schedule-deadlines-entry', 'data-case-action': 'case-schedule-deadlines', 'aria-label': '同案动作 办案日程' }),
            /* Stage 3 Batch 3：案件工作台语境入口直达案件可视化（按需懒加载，透传 caseId 与 view）。 */
            [['timeline', '时间线'], ['relation_graph', '关系图'], ['charts', '图表与导出']].map(([view, label]) => button(label, () => {
              if (onNavigateApplication?.('case-visualization', { caseId: selected.case.id, view })) { setNotice(`已打开本案${label}（案卷目标 ${selected.case.id}）。`); return }
              setError(`${label}入口暂不可用，请刷新应用入口。`)
            }, busy, { key: 'case-viz-' + view, 'data-case-action': 'viz-' + view, 'aria-label': '同案动作 ' + label })),
            /* P15-W02（C011）：把当前会话绑定到本案——绑定后新线程召回本案背景；
               成功后给「打开记忆库」（进 memory-library 插件页）。 */
            h('span', { key: 'bind-memory-group', style: { display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
              button('用于本会话', bindMemoryForSession, busy || memoryBindBusy, { key: 'bind-memory', 'data-case-action': 'bind-memory', 'aria-label': '同案动作 用于本会话' }),
              memoryBindNotice && h('span', { key: 'bind-memory-notice', role: 'status', 'data-memory-bind-notice': true, style: { color: color.muted, fontSize: 12 } }, memoryBindNotice + ' ',
                onNavigateApplication && button('打开记忆库', () => { if (!onNavigateApplication?.('memory-library')) setError('记忆库入口暂不可用，请刷新应用入口。') }, false, { key: 'open-memory-library', 'data-open-memory-library': true }))))),
          h(ExecutionPanel,{caseId:selected.case.id,key:selected.case.id,navigate:navigateCaseLink}),
          (['closed','archived'].includes(selected.case.case_status)||selected.closure?.fee||selected.case.closureFee?.id)&&h('section',{'aria-label':'案件结案代理费',style:{padding:14,border:'1px solid var(--ds-border)',borderRadius:6,margin:'14px 0'}},h('h3',{style:{marginTop:0}},'结案代理费'),h('p',null,'主档约定：'+(selected.case.agency_fee_cents===''?'尚未确认':money(selected.case.agency_fee_cents)+'元')+' · 结案日期：'+(selected.case.closed_on||'尚未登记')),selected.closure?.partial?.fee&&h('p',{role:'note',style:{color:color.danger}},selected.closure.partial.fee),selected.closure?.fee?h('div',null,h('p',{'aria-label':'实际案件代理费'},`${money(selected.closure.fee.amount_cents)}元 · ${selected.closure.fee.status==='received'?'已收，实际到账日 '+selected.closure.fee.received_on:'待收'}`),button('打开案件费用台账',()=>{if(!onNavigateApplication?.('juscite-revenue',{sourceId:selected.closure.fee.id,caseId:selected.case.id}))setError('费用台账入口暂不可用，请刷新应用入口。')},busy)):selected.case.closed_on&&!selected.closure?.fee_deleted&&button('重试结案代理费入账',()=>run(async()=>{const result=await caseRequest('/workbench/closure-fee',{id:selected.case.id});await open(selected.case.id);setNotice(result.partial?.fee||'案件来源费用已关联，重复提交不会增加记录。')}),busy),h('p',{style:{color:color.muted}},'标的额与代理费分别登记。实际到账、人工改账和删除由唯一费用台账保存；重复结案不覆盖这些记录。')),
          button('核查本案引文', () => {
            const caseId = selected.case.id
            if (!onNavigateApplication?.('juscite-cases-workbench', { caseId }, {
              id: crypto.randomUUID(), kind: 'checkCitations', payload: { caseId }
            })) setError('案件引文材料入口不可用')
          }, busy),
          h(JurisdictionSelectRegion,{key:'jurisdiction-'+selected.case.id,caseId:selected.case.id,onAskAgent}),
          h(CasePlaybook,{key:'playbook-'+selected.case.id,caseId:selected.case.id}),
          h(CaseThreads,{key:selected.case.id,caseId:selected.case.id,activeThreadId,onSelectThread}),
          h(CaseBlockersBanner,{key:'blockers-'+selected.case.id,caseId:selected.case.id}),
          h('div', { role: 'tablist', 'aria-label': '案件资料', style: { display: 'flex',flexWrap:'wrap', gap: 8, marginBottom: 16 } }, [['nodes','工作节点'],['tasks','关联待办'],['deadlines','法律期限'],['schedule','办案日程'],['hearings','庭期'],['parties','当事人'],['evidence','证据材料'],['analysis','案件分析'],['trial','模拟庭审'],['execution','执行立场'],['facts','事实候选'],['factsheet','事实底稿'],['chronology','编年史'],['interview','问卷文件'],['mail','回邮短码'],['notes','办案笔记'],['profile','画像待核'],['processing','合规登记'],['filings','实体合规'],['own-words','法官原话'],['docket','来文监查'],['syllogism','三段论'],['folders','案卷夹'],['archive','结案案卷'],['contracts','合同台账'],['access','访问权限'],['team','团队接力'],['filing-env','立案环境']].map(([key, label]) => button(label, () => setTab(key), false, { key, role: 'tab', 'aria-selected': tab === key }))),
          tab === 'filing-env' && h(CourtFilingEnvTab, { key: 'filing-env-' + selected.case.id, api: caseRequest }),
          tab === 'factsheet' && h(FactSheetPanel, { key: 'factsheet-' + selected.case.id, caseId: selected.case.id }),
          tab === 'factsheet' && h(TrialAnalysisPanel, { key: 'trial-analysis-' + selected.case.id, caseId: selected.case.id, parties }),
          tab === 'chronology' && h(ChronologyPanel, { key: 'chronology-' + selected.case.id, caseId: selected.case.id }),
          tab === 'facts' && h(CaseFactCandidates,{key:'facts-'+selected.case.id,caseId:selected.case.id}),
          tab === 'analysis' && h(CaseAnalysis,{key:selected.case.id,caseId:selected.case.id,onTab:setTab}),
          tab === 'trial' && h(TrialRehearsalPanel,{key:'trial-'+selected.case.id,caseId:selected.case.id,evidence,parties,caseRevision:selected.case.revision,api:caseRequest}),
          tab === 'execution' && h(ExecutionStancePanel,{key:'exec-'+selected.case.id,caseId:selected.case.id,evidence,parties,caseRevision:selected.case.revision,api:caseRequest}),
          tab === 'processing' && h(ComplianceRegisterTab,{key:'register-'+selected.case.id,caseId:selected.case.id}),
          tab === 'filings' && h(EntityComplianceTab,{key:'register-'+selected.case.id,caseId:selected.case.id}),
          tab === 'profile' && h(ExtractionProfileTab, { key:'register-'+selected.case.id,caseId: selected.case.id, caseRevision: selected.case.revision, onChanged: () => open(selected.case.id) }),
          tab === 'nodes' && h('div', null, h('p', { style: { color: color.muted } }, '节点日期待律师确认，不自动生成法定期限。'),
            h('form', { style: { display: 'flex', gap: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { await caseRequest('/stages/add', { caseId: selected.case.id, name: nodeName }); setNodeName(''); await open(selected.case.id) }) } },
              h('input', { required: true, value: nodeName, onChange: (e) => setNodeName(e.target.value), 'aria-label': '新增工作节点', placeholder: '补充本案工作节点', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '新增节点')),
            nodeEditing&&h('form',{'aria-label':'调整工作节点',onSubmit:e=>{e.preventDefault();run(async()=>{await caseRequest('/workbench/node',{caseId:selected.case.id,nodeId:nodeEditing.id,expectedRevision:selected.case.revision,name:nodeEditing.name,dueDate:nodeEditing.dueDate||null});await open(selected.case.id);setNotice('节点名称和工作日期已保存；关联待办的人工内容与法律期限保持独立。')})},style:{padding:14,border:'1px solid var(--ds-border)',margin:'12px 0',display:'flex',gap:10,flexWrap:'wrap'}},h('label',null,'节点名称 ',h('input',{'aria-label':'节点名称',required:true,value:nodeEditing.name,style:control,onChange:e=>setNodeEditing({...nodeEditing,name:e.target.value})})),h('label',null,'节点工作日期 ',h('input',{'aria-label':'节点工作日期',type:'date',value:nodeEditing.dueDate||'',style:control,onChange:e=>setNodeEditing({...nodeEditing,dueDate:e.target.value})})),h('button',{type:'submit',style:primaryControl,disabled:busy},'保存节点调整'),button('取消节点调整',()=>{setNodeEditing(null);setNotice('已取消，节点修改未保存。')},busy)),
            selected.nodes.map((node,index)=>{const task=links?.tasks?.find(task=>task.origin?.kind==='case-node'&&task.origin.id===node.id&&task.origin.action==='execute'),deadlines=links?.deadlines?.filter(deadline=>deadline.nodeId===node.id)||[];return h('div',{key:node.id,role:'group','aria-label':targetNodeId===node.id?'定位程序节点':node.name,'data-case-node-id':node.id,ref:targetNodeId===node.id?targetNodeRef:null,style:{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center',padding:'10px 0',borderBottom:'1px solid var(--ds-border)',...(targetNodeId===node.id?{background:'var(--ds-accent-soft)'}:{})}},
              h('input',{type:'checkbox',checked:node.status==='done',disabled:busy,'aria-label':`${node.status==='done'?'恢复':'完成'}${node.name}`,onChange:()=>commitNodeState(node,node.status==='done'?'open':'done')}),h('span',{style:{flex:'1 1 190px'}},node.name,h('small',{style:{display:'block',color:color.muted,marginTop:4}},'工作日期：'+(node.dueDate||'未登记')+(node.templateKey?' · '+(procedures[node.templateKey.split(':')[0]]||''):' · 补充或历史节点'))),
              button('调整节点',()=>setNodeEditing({id:node.id,name:node.name,dueDate:node.dueDate||''}),busy,{'aria-label':'调整节点 '+node.name}),button('↑',()=>moveNode(node,'up'),busy||index===0,{'aria-label':'上移节点 '+node.name}),button('↓',()=>moveNode(node,'down'),busy||index===selected.nodes.length-1,{'aria-label':'下移节点 '+node.name}),
              task?h(React.Fragment,null,button('待办 · '+({queued:'待办',done:'已完成',cancelled:'已取消'}[task.status]||task.status),()=>navigateCaseLink('butler-tasks',{caseId:selected.case.id,sourceId:task.id}),busy,{'aria-label':'查看节点待办 '+node.name}),button('同步待办状态',()=>commitNodeState(node,node.status),busy,{'aria-label':'同步节点待办 '+node.name})):node.status!=='done'&&button('关联或生成待办',()=>run(async()=>{const result=await caseRequest('/workbench/node-task',{caseId:selected.case.id,nodeId:node.id});await open(selected.case.id);setNotice(result.partial?.task||(result.task.status==='cancelled'?'原待办已被用户取消，本次保留其状态。':'真实待办已关联，同来源重试不重复或覆盖人工内容。'))}),busy,{'aria-label':'生成节点待办 '+node.name}),
              button(deadlines.length?'期限 '+deadlines.map(row=>row.dueDate+' · '+({queued:'未完成',done:'已完成',cancelled:'已取消'}[row.status]||row.status)).join('；'):'登记/复核期限',()=>navigateCaseLink('butler-deadlines',{caseId:selected.case.id,sourceId:deadlines[0]?.id||node.id}),busy,{'aria-label':'查看节点期限 '+node.name}))})),
          ['tasks','deadlines','hearings'].includes(tab)&&h('section',{'aria-label':{tasks:'本案真实待办',deadlines:'本案法律期限',hearings:'本案真实庭期'}[tab]},h('p',{style:{color:color.muted}},tab==='tasks'?'由待办模块保存；手动事项与节点派生事项均按真实来源显示。':tab==='deadlines'?'仅显示期限拥有者已登记记录，工作节点日期不当作法定期限；节点完成也不自动完成法律期限。':'仅按案件关联真实庭期，不推断庭期与工作节点的关系。'),button({tasks:'打开本案待办',deadlines:'打开本案期限',hearings:'登记/查看本案庭期'}[tab],()=>navigateCaseLink({tasks:'butler-tasks',deadlines:'butler-deadlines',hearings:'hearing-calendar'}[tab],{caseId:selected.case.id}),busy),!links?h('p',null,'正在读取关联来源…'):!links.available[tab]?h('p',{role:'note',style:{color:color.danger}},'关联拥有者暂不可用：'+links.partial?.[tab]):!links[tab].length?h('p',{style:{color:color.muted}},'本案尚无对应登记，可通过上方入口办理。'):h('ul',null,links[tab].map(row=>h('li',{key:row.id,style:{margin:'14px 0'}},button(row.title,()=>navigateCaseLink({tasks:'butler-tasks',deadlines:'butler-deadlines',hearings:'hearing-calendar'}[tab],{caseId:selected.case.id,sourceId:row.id}),busy),h('span',null,' · '+({queued:'未完成',done:'已完成',cancelled:'已取消',planned:'计划中',confirmed:'已确认',rescheduled:'已改期',held:'已开庭'}[row.status]||row.status)+' · '+(row.dueDate||row.due||row.start||'日期未登记')))))),
          tab === 'parties' && h('div', null, parties.length ? parties.map((p) => h('div', { key: p.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
              h('span', { style: { flex: '1 1 220px' } }, `${p.name} · ${PARTY_ROLES.find(([key]) => key === p.role)?.[1] || p.role}`, p.clientId ? h('span', { style: { color: color.muted } }, ' · 客户ID ' + p.clientId) : null),
              button('编辑', () => { setEditingParty({ id: p.id, name: p.name, role: p.role, clientId: p.clientId || '' }); setError(''); setNotice('') }, busy, { 'data-edit-party': p.id })),
            editingParty?.id === p.id && h('form', { 'aria-label': '编辑当事人', style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { try { await caseRequest('/parties/update', { caseId: selected.case.id, partyId: p.id, name: editingParty.name, role: editingParty.role, clientId: editingParty.clientId, expectedRevision: selected.case.revision }); setEditingParty(null); await open(selected.case.id); setNotice('当事人已保存；partyId 不变') } catch (updateError) { if (updateError.payload?.code === 'revision_conflict') { setError('案件已被另一窗口修改'); await open(selected.case.id) } else throw updateError } }) } },
              h('input', { 'aria-label': '当事人姓名', required: true, value: editingParty.name, style: control, onChange: (e) => setEditingParty({ ...editingParty, name: e.target.value }) }),
              h('select', { 'aria-label': '当事人角色', value: editingParty.role, style: control, onChange: (e) => setEditingParty({ ...editingParty, role: e.target.value }) }, PARTY_ROLES.map(([value, label]) => h('option', { key: value, value }, label))),
              h('input', { 'aria-label': '关联客户ID（可空）', placeholder: '关联客户ID（可空）', value: editingParty.clientId, style: control, onChange: (e) => setEditingParty({ ...editingParty, clientId: e.target.value }) }),
              h('button', { type: 'submit', style: control, disabled: busy }, '保存当事人'),
              button('取消编辑当事人', () => setEditingParty(null), busy)))) : h('p', { style: { color: color.muted } }, '暂无单独登记的当事人；委托人已保存在案件主档。')),
          tab === 'schedule' && h('div', null, h('p', { style: { color: color.muted } }, '按六类记录本案办案待办（动议/证据/期限跟踪/等待外部/会访/其他办案事项）；来源提取的候选先待确认，拟办不进真实期限/庭期统计。'), button('打开本案办案日程', () => navigateCaseLink('butler-deadlines', { caseId: selected.case.id, view: 'case-schedule' }), busy)),
          tab === 'evidence' && h('div', null,
            h('div', {
              'data-p13-w11-dropzone': '',
              style: { border: '1px dashed var(--ds-border)', borderRadius: 6, padding: '8px 10px', marginBottom: 8 },
              onDragOver: (e) => { e.preventDefault?.() },
              onDrop: (e) => {
                e.preventDefault?.()
                const dropped = [...(e.dataTransfer?.files || [])]
                if (!dropped.length) return
                run(async () => {
                  const items = []
                  for (const file of dropped) {
                    const bytes = new Uint8Array(await file.arrayBuffer())
                    let bin = ''
                    for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768))
                    items.push({ name: file.name, size: file.size, contentBase64: btoa(bin) })
                  }
                  const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/materials/import', 'POST', JSON.stringify({ caseId: selected.case.id, items }))
                  const payload = JSON.parse(resp.body || '{}')
                  if (!resp.ok || payload.ok === false) throw new Error(payload.message || payload.error || '导入失败')
                  setImportReceipts(payload.items || [])
                  await open(selected.case.id)
                })
              },
            },
              h('span', { style: { color: color.muted, marginRight: 8 } }, '拖放文件到此入卷，或选择文件导入：'),
              h('input', {
                type: 'file', multiple: true, 'aria-label': '选择材料导入案卷', disabled: busy,
                onChange: (e) => {
                  const picked = [...(e.target.files || [])]; e.target.value = ''
                  if (!picked.length) return
                  run(async () => {
                    const items = []
                    for (const file of picked) {
                      const bytes = new Uint8Array(await file.arrayBuffer())
                      let bin = ''
                      for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768))
                      items.push({ name: file.name, size: file.size, contentBase64: btoa(bin) })
                    }
                    const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/materials/import', 'POST', JSON.stringify({ caseId: selected.case.id, items }))
                    const payload = JSON.parse(resp.body || '{}')
                    if (!resp.ok || payload.ok === false) throw new Error(payload.message || payload.error || '导入失败')
                    setImportReceipts(payload.items || [])
                    await open(selected.case.id)
                  })
                },
              }),
              importReceipts.length > 0 && h('ul', { 'data-p13-w11-import-receipts': '', style: { margin: '6px 0 0', paddingLeft: 18 } },
                importReceipts.map((r, i) => h('li', { key: i, style: r.error ? { color: color.danger } : undefined }, r.name + (r.error ? ' · ' + (r.reason || r.error) : ' → ' + r.path))))),
            h('textarea',{'aria-label':'证据原件路径',placeholder:'每行填写一条本机原件完整路径',value:source,onChange:e=>setSource(e.target.value),style:control}),
            button('登记原件',()=>registerFiles(source.split(/\r?\n/).map(p=>p.trim()).filter(Boolean)),busy||!source.trim()),
            button('复核来源',()=>run(()=>open(selected.case.id)),busy),
            receipts.map((r,i)=>h('p',{key:i,style:r.error?{color:color.danger}:undefined},r.fromPath+' · '+(r.error||r.row.id+' · '+r.row.size+' 字节'),r.error&&button('重试',()=>registerFiles([r.fromPath]),busy))),
            evidence.map(item=>{const focused=targetNodeId===item.id||(activeEvidenceFocus?.evidenceId===item.id);return h('p',{key:item.id,'data-case-evidence-id':item.id,ref:focused?targetEvidenceRef:null,style:focused?{background:'var(--ds-accent-soft)',padding:8}:undefined},
              item.name+' · '+item.id+' · '+item.sourcePath+' · '+item.size+' 字节'+(item.sha256?' · 完整性已记录':''),
              activeEvidenceFocus?.evidenceId===item.id&&h('span',{'data-evidence-source-label':true,style:{marginLeft:8,color:'var(--ds-accent)'}},'↳ '+activeEvidenceFocus.label),
              h(EvidenceConfirmAction,{key:'confirm-'+item.id,row:item,api:caseRequest,onConfirmed:(result)=>{setNotice('证据已确认：'+(result.approvedBy||''));setEvidence((old)=>old.map((ev)=>ev.id===result.id?{...ev,...result}:ev))}}),
              h('span', { style: { marginLeft: 8 } },
                h('input', { 'aria-label': '移动到目标子目录 ' + item.name, placeholder: 'documents/', value: moveTargets[item.id] || '', style: { ...control, width: 120 }, onChange: (e) => setMoveTargets((prev) => ({ ...prev, [item.id]: e.target.value })) }),
                button('移动到…', () => run(async () => {
                  const dest = (moveTargets[item.id] || '').trim()
                  if (!dest) throw new Error('请填写目标子目录')
                  const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/materials/move', 'POST', JSON.stringify({ caseId: selected.case.id, from: item.sourcePath || ('evidence/' + item.name), to: dest }))
                  const payload = JSON.parse(resp.body || '{}')
                  if (!resp.ok || payload.ok === false) throw new Error(payload.message || payload.error || '移动失败')
                  setNotice('已移动至 ' + payload.to)
                  await open(selected.case.id)
                }), busy)),
              item.sourceAvailable===false&&h('span',null,'来源不可用。请在登记框填写一条新路径。',button('复核恢复',()=>{
                if(window.confirm('保留原记录 '+item.id+'，从以下新路径另行登记材料？\n'+source.trim()))registerFiles([source.trim()])
              },busy||!source.trim()||source.trim().includes('\n'))))}), h(CaseMaterialJobs, { key:selected.case.id, caseId: selected.case.id }), h(EvidenceWorkbenchPanel,{key:'evidence-work-'+selected.case.id,caseId:selected.case.id,api:caseRequest,navigate:navigateCaseLink}), h(CaseAiAnalysisPanels,{key:'case-ai-'+selected.case.id,caseId:selected.case.id,api:caseRequest,evidence}), h(MaterialPages,{key:'pages-'+selected.case.id,caseId:selected.case.id,api:caseRequest,evidence,onAskAgent}), h(MaterialVolume,{key:'materials-'+selected.case.id,caseId:selected.case.id,api:caseRequest}), h(EvidencePanel,{key:'volume-'+selected.case.id,caseId:selected.case.id,api:caseRequest,button,control}), h(CasesBatesPanel,{key:'bates-'+selected.case.id,caseId:selected.case.id,api:caseRequest}), h(PartyCertificates,{key:'cert-'+selected.case.id,caseId:selected.case.id}), h(CaseReviewPanel, { caseId: selected.case.id, evidence, notes: selected.notes, onChanged: () => open(selected.case.id), busy }), h(SelectedMaterialsAnalysis, { caseId: selected.case.id, caseNo: selected.case.case_no || selected.case.caseNo || '', evidence, api: caseRequest, busy }), h(CitationAnchorPanel, { caseId: selected.case.id, evidence }), h(CourtPresentPanel, { caseId: selected.case.id, evidence, api: caseRequest })),
          tab === 'evidence' && h(React.Fragment,{key:'brief-tools-'+selected.case.id},h(BriefCorrection,{caseId:selected.case.id,api:caseRequest}),h(OpinionButton,{caseId:selected.case.id,api:caseRequest})),
          tab === 'interview' && h(InterviewsPanel, {key:selected.case.id,caseId:selected.case.id,api:caseRequest,button,evidence,activeThreadId,download:downloadContractFile}),
          tab === 'interview' && h(CaseInterviewFiles, { caseId: selected.case.id, owner: selected.case.owner }),
          /* P01-W53 回邮短码 tab：短码地址管理 + 待核草稿确认/驳回 + 签名/解析失败如实标注。 */
          tab === 'mail' && h(React.Fragment,{key:selected.case.id},
            h(DiscussionPanel,{caseId:selected.case.id}),h(FaxPage,{caseId:selected.case.id}),h(ChatPage,{caseId:selected.case.id}),
            h(CaseMailPanel, { caseId: selected.case.id, owner: selected.case.owner })),
          tab === 'notes' && h('div', null, selected.notes.map((n) => { const extra = noteExtras[n.id]; return h('div', { key: n.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
            h('p', { style: { whiteSpace: 'pre-wrap' } }, n.body),
            button('版本与材料', () => { setNotePanel(notePanel === n.id ? null : n.id); setNoteBody(n.body); setNoteMaterial(''); setError(''); setNotice('') }, busy, { 'data-note-versions': n.id, 'aria-label': '版本与材料 ' + (n.body || '').split('\n')[0].slice(0, 20) }),
            notePanel === n.id && h('div', { 'data-note-panel': n.id, style: { marginTop: 8 } },
              h('textarea', { 'aria-label': '编辑笔记正文', value: noteBody, onChange: (e) => setNoteBody(e.target.value), style: { ...control, width: '100%', minHeight: 70 } }),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
                button('保存新版本', () => run(async () => { await caseRequest('/notes/save-version', { caseId: selected.case.id, noteId: n.id, body: noteBody, expectedRevision: extra?.revision }); setNotice('笔记新版本已保存；旧正文已入版本历史'); await open(selected.case.id) }), busy || !noteBody.trim(), { 'data-save-note-version': n.id }),
                h('input', { 'aria-label': '挂接材料ID', placeholder: '粘贴本案材料ID后挂接', value: noteMaterial, style: { ...control, flex: '1 1 200px' }, onChange: (e) => setNoteMaterial(e.target.value) }),
                button('挂接', () => run(async () => { await caseRequest('/notes/materials', { caseId: selected.case.id, noteId: n.id, materialId: noteMaterial.trim() }); setNoteMaterial(''); await open(selected.case.id); setNotice('材料已挂接到本条笔记') }), busy || !noteMaterial.trim(), { 'data-bind-note-material': n.id })),
              h('p', { style: { color: color.muted } }, '已挂材料：' + ((extra?.materials || []).join('、') || '无（解绑只解除关联，不删除证据面材料）')),
              (extra?.versions || []).length ? h('ol', { 'aria-label': '笔记历史版本' }, extra.versions.map((v) => h('li', { key: v.seq, style: { margin: '6px 0' } }, h('span', { style: { color: color.muted } }, new Date(v.editedAt).toLocaleString() + ' 的旧正文：'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, v.body)))) : h('p', { style: { color: color.muted } }, '暂无历史版本。'))) }), h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await caseRequest('/notes/add', { caseId: selected.case.id, body: note }); setNote(''); await open(selected.case.id) }) } }, h('textarea', { required: true, value: note, onChange: (e) => setNote(e.target.value), 'aria-label': '新增办案笔记', style: { ...control, width: '100%', minHeight: 80 } }), h('button', { type: 'submit', disabled: busy, style: control }, '保存笔记'))))),
          /* P02-W16（A1168/A0407）：画像待核 tab 与法官原话核查 tab（串行追加；本包组件，不进前包函数体）。 */
          tab === 'own-words' && h(OwnWordsPanel, { caseId: selected.case.id, caseTitle: selected.case.title, court: selected.case.court || '' }),
          /* P08-W06（A0399）：来文监查页签——feed 检查记录/文书候选/deadline lead 待核列表。 */
          tab === 'docket' && h(DocketWatchPanel, { caseId: selected.case.id, onChanged: () => open(selected.case.id) }),
          /* P04-W07（A0642）：显式法律三段论 tab——四步结构登记+weakLinks 转补件任务（走现 /workbench/node-task）。 */
          tab === 'syllogism' && h(SyllogismPanel, { caseId: selected.case.id, evidence, onAskAgent }),
          tab === 'folders' && h(CaseFoldersTree, { key: 'folders-' + selected.case.id, caseId: selected.case.id, expectedRevision: selected.case.revision, api: caseRequest, onChanged: () => open(selected.case.id), busy }),
          tab === 'archive' && h(CaseArchiveTab, { key: 'archive-' + selected.case.id, caseRow: selected.case, api: caseRequest, onChanged: () => open(selected.case.id), busy }),
          /* P12-W08：合同台账页签（四面板：合同列表/补充协议/文件夹绑定/扫描会话）。 */
          tab === 'contracts' && h(ContractsTab, { key: 'contracts', api: caseRequest, defaultCaseId: selected.case.id, busy }),
          /* P14-W03：访问权限两列面板（左=成员/组，右=当前授权与逐案批量结果）。 */
          tab === 'access' && h(CaseAccessPanel, { key: 'access-' + selected.case.id, caseId: selected.case.id, api: caseRequest }),
          /* P14-W59：团队 LAN 接力与备注接力子视图。 */
          tab === 'team' && h(TeamPanel, { key: 'team-' + selected.case.id, caseId: selected.case.id, api: caseRequest }))
  }
  const leadStyles = `.jc-leads{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background)}.jc-leads *{box-sizing:border-box}.jc-leads input,.jc-leads select,.jc-leads textarea{font:inherit;color:inherit;background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px;min-height:36px}.jc-leads label{display:grid;gap:6px}.jc-leads .muted{color:var(--ds-text-muted);line-height:1.6}.jc-leads .actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.jc-leads .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.jc-leads .board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:22px}.jc-leads .column{min-width:0;border-top:2px solid var(--ds-border);padding-top:12px}.jc-leads .lead{border-bottom:1px solid var(--ds-border);padding:15px 0}.jc-leads h1{font-size:24px;margin:0;font-weight:600}.jc-leads h2{font-size:18px;font-weight:550}.jc-leads .danger{color:var(--ds-danger)}.jc-leads .primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}@media(max-width:1000px){.jc-leads .board{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.jc-leads{padding:16px}.jc-leads .board,.jc-leads .fields{grid-template-columns:1fr}}`
  const leadStages = { lead: '潜在线索', prospect: '意向沟通', converted: '已委托', lost: '已流失' }
  const freshLead = () => ({ title:'',contact_name:'',phone:'',source:'',owner:'',party:'',caseNo:'',case_type:'civil_first',cause:'',court:'',our_role:'',opponent:'',note:'',client_id:'',amount:'0.00',agency_fee:'',status:'lead',registered_on:new Date().toLocaleDateString('sv-SE'),next_follow_up:'',opened_on:'' })
  function LeadApplication({ navigationTarget, onNavigateApplication } = {}) {
    const [data,setData]=useState(null),[query,setQuery]=useState(''),[stage,setStage]=useState(''),[selected,setSelected]=useState(null),[form,setForm]=useState(null)
    const [procedures,setProcedures]=useState({}),[clients,setClients]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const [follow,setFollow]=useState(null),[review,setReview]=useState(false),[reason,setReason]=useState('')
    const listRequest=useRef(0),detailRequest=useRef(0)
    const refresh=async()=>{const seq=++listRequest.current;const value=await api('/leads?'+new URLSearchParams({q:query,status:stage}));if(seq===listRequest.current)setData(value)}
    const open=async(id)=>{const seq=++detailRequest.current;setSelected(null);setForm(null);setFollow(null);setError('');setNotice('');setReview(false);setReason('');const value=await api('/leads/item?id='+encodeURIComponent(id));if(seq===detailRequest.current)setSelected(value)}
    const run=async(action)=>{setBusy(true);setError('');try{await action()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{refresh().catch(e=>setError(e.message))},[query,stage])
    useEffect(()=>{Promise.all([api('/workbench/meta'),api('/clients?limit=500')]).then(([meta,roster])=>{setProcedures(meta.procedures);setClients(roster.clients)}).catch(e=>setError(e.message))},[])
    useEffect(()=>{if(navigationTarget?.sourceId)run(()=>open(navigationTarget.sourceId))},[navigationTarget])
    const reset=()=>{detailRequest.current++;setSelected(null);setForm(null);setFollow(null);setError('');setNotice('')}
    const edit=(row)=>{setForm({...row,amount:money(row.amount_cents),agency_fee:row.agency_fee_cents===''?'':money(row.agency_fee_cents)});setFollow(null);setError('')}
    const save=()=>run(async()=>{const value=await api('/leads/save',{...form,amount_cents:centsOf(form.amount),agency_fee_cents:form.agency_fee===''?'':centsTextOf(form.agency_fee,'代理费'),...(form.id?{expectedRevision:form.revision}:{})});setForm(null);setSelected(value);await refresh();setNotice('线索已保存到本机')})
    const convert=()=>run(async()=>{const value=await api('/leads/convert',{id:selected.lead.id,expectedRevision:selected.lead.revision,conflictReviewed:review,conflictReason:reason});setSelected(value);await refresh();setNotice(value.partial?.task||'办理委托完成，案件与待办已关联')})
    const field=(label,key,type='text',required=false,disabled=false)=>h('label',null,label,h('input',{'aria-label':label,type,required,disabled,value:form[key]??'',onChange:e=>setForm({...form,[key]:e.target.value})}))
    const row=selected?.lead,stats=data?.statistics
    return h('section',{className:'jc-leads','data-leads-workbench':true},h('style',null,leadStyles),h('header',{className:'actions',style:{justifyContent:'space-between'}},h('div',null,h('h1',null,'案源空间'),h('p',{className:'muted'},'从初次联系到正式委托，跟进与转换记录保存在本机。')),h('div',{className:'actions'},button('刷新线索',()=>run(refresh),busy),button('新建线索',()=>{reset();setForm(freshLead())},busy,{style:primaryControl}))),
      error&&h('p',{role:'alert',className:'danger'},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:960}},h('h2',null,form.id?'编辑线索':'登记线索'),h('div',{className:'fields'},
        field('线索标题','title','text',true),field('联系人姓名','contact_name','text',true),field('联系电话','phone'),field('线索来源','source'),field('线索承办人','owner'),field('线索登记日','registered_on','date',true),field('下次跟进日','next_follow_up','date'),
        h('label',null,'线索阶段',h('select',{'aria-label':'线索阶段',value:form.status,disabled:!!form.case_id,onChange:e=>setForm({...form,status:e.target.value})},Object.entries(leadStages).filter(([key])=>key!=='converted'||form.case_id).map(([key,label])=>h('option',{key,value:key},label)))),
        h('label',null,'关联既有当事人',h('select',{'aria-label':'关联既有当事人',value:form.client_id,onChange:e=>setForm({...form,client_id:e.target.value})},h('option',{value:''},'暂不关联'),clients.map(client=>h('option',{key:client.id,value:client.id},client.name+' · '+client.id.slice(-6))))),
        field('拟委托人','party','text',false,!!form.case_id),field('拟案件案号','caseNo','text',false,!!form.case_id),h('label',null,'拟案件程序',h('select',{'aria-label':'拟案件程序',disabled:!!form.case_id,value:form.case_type,onChange:e=>setForm({...form,case_type:e.target.value})},Object.entries(procedures).map(([key,label])=>h('option',{key,value:key},label)))),field('拟案件案由','cause','text',false,!!form.case_id),field('拟受理机关','court','text',false,!!form.case_id),field('拟我方角色','our_role','text',false,!!form.case_id),field('拟对方主体','opponent','text',false,!!form.case_id),field('标的额（元）','amount','text',true,!!form.case_id),field('约定代理费（元，可留空）','agency_fee','text',false,!!form.case_id),field('拟收案日期','opened_on','date'),h('label',{style:{gridColumn:'1/-1'}},'线索备注',h('textarea',{'aria-label':'线索备注',rows:3,value:form.note,onChange:e=>setForm({...form,note:e.target.value})}))),
        h('p',{className:'muted'},'案件字段可在初次联系后补齐，办理委托时按既有收案要求核对。标的额与代理费分别记录；此处代理费尚未入收入账。'),h('div',{className:'actions'},h('button',{type:'submit',disabled:busy,style:primaryControl},'保存线索'),button('取消线索编辑',()=>{setForm(null);setError('');setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'actions'},button('返回线索列表',reset,busy),button('编辑线索',()=>edit(row),busy),button('登记跟进',()=>{setFollow({body:'',followed_on:new Date().toLocaleDateString('sv-SE'),next_follow_up:row.next_follow_up});setError('')},busy)),h('h2',null,row.title),h('p',null,`${row.contact_name} · ${row.phone||'未登记电话'} · ${leadStages[row.status]}`),h('p',{className:'muted'},`${row.source||'来源待补'} · ${row.owner||'承办人待补'} · 下次跟进 ${row.next_follow_up||'未约定日期'}`),h('p',null,`${row.party||'拟委托人待补'} · ${row.court||'受理机关待补'} · ${row.our_role||'我方角色待补'} · 标的额${money(row.amount_cents)}元`),row.note&&h('p',{style:{whiteSpace:'pre-wrap'}},row.note),
        row.case_id&&h('div',{className:'actions'},h('span',null,'已关联案件 '+row.case_id),button('打开关联案件',()=>{if(!onNavigateApplication||onNavigateApplication('juscite-cases-workbench',{caseId:row.case_id})===false)setError('关联案件入口未就绪，请稍后重试；已保存的关联不变。')},busy)),
        (!row.case_id&&['lead','prospect'].includes(row.status)||row.task_status==='pending')&&h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:16}},h('h2',null,row.case_id?'补齐委托待办':'办理委托'),h('p',{className:'muted'},'沿既有案件主档建案，并生成23个工作清单节点；工作清单不等于法定期限。'),!row.case_id&&h('div',null,h('label',{className:'actions'},h('input',{type:'checkbox',checked:review,onChange:e=>setReview(e.target.checked),'aria-label':'已完成人工冲突复核'}),'命中冲突线索时，已进行专业复核'),review&&h('label',null,'人工复核理由',h('input',{'aria-label':'人工复核理由',value:reason,onChange:e=>setReason(e.target.value)}))),row.task_error&&h('p',{className:'danger'},row.task_error),button(row.case_id?'重试委托待办':'确认办理委托',convert,busy)),
        follow&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/leads/follow',{...follow,id:row.id,expectedRevision:row.revision});setSelected(value);setFollow(null);await refresh();setNotice('跟进记录已保存')})},style:{marginTop:22,maxWidth:700}},h('h2',null,'登记本次跟进'),h('label',null,'本次跟进内容',h('textarea',{'aria-label':'本次跟进内容',required:true,rows:3,value:follow.body,onChange:e=>setFollow({...follow,body:e.target.value})})),h('div',{className:'fields'},h('label',null,'本次跟进日期',h('input',{'aria-label':'本次跟进日期',type:'date',required:true,value:follow.followed_on,onChange:e=>setFollow({...follow,followed_on:e.target.value})})),h('label',null,'约定下次跟进日',h('input',{'aria-label':'约定下次跟进日',type:'date',value:follow.next_follow_up,onChange:e=>setFollow({...follow,next_follow_up:e.target.value})}))),h('div',{className:'actions',style:{marginTop:12}},h('button',{type:'submit',disabled:busy,style:control},'保存跟进'),button('取消跟进',()=>setFollow(null),busy))),
        h('h2',null,'跟进历史'),selected.follows.length?selected.follows.map(item=>h('article',{key:item.id,style:{borderBottom:'1px solid var(--ds-border)',padding:'12px 0'}},h('strong',null,item.followed_on),h('p',{style:{whiteSpace:'pre-wrap'}},item.body),h('p',{className:'muted'},'当时约定下次跟进：'+(item.next_follow_up||'无日期')))):h('p',{className:'muted'},'暂无跟进记录。')):
      h('div',null,h('label',{style:{maxWidth:500}},'搜索姓名、电话或线索',h('input',{'aria-label':'搜索姓名、电话或线索',placeholder:'姓名 / 电话 / 委托人 / 来源',value:query,onChange:e=>setQuery(e.target.value)})),stats&&h('p',{className:'muted','aria-label':'案源转化口径'},`实际线索${stats.denominator}条 · 已委托${stats.converted}条 · 转化率${stats.conversion_percent===null?'暂无分母':stats.conversion_percent+'%'} · 逾期跟进${stats.overdue}条`),h('div',{className:'actions',style:{marginTop:12}},button('全部阶段',()=>setStage(''),busy),...Object.entries(leadStages).map(([key,label])=>button(`${label} ${stats?.stages[key]??0}`,()=>setStage(key),busy,{'aria-pressed':stage===key}))),
        !data&&!error&&h('p',{className:'muted'},'正在读取本机线索…'),data&&!data.records.length&&h('p',{className:'muted'},'当前范围还没有线索，可登记新的联系。'),data&&data.records.length>0&&h('div',{style:{overflowX:'auto',marginTop:20}},
          h('table',{'aria-label':'案源线索表',style:{width:'100%',borderCollapse:'collapse'}},
            h('thead',null,h('tr',null,['线索与联系人','阶段','下次跟进','来源 / 承办'].map(label=>h('th',{key:label,style:{...leadCell,color:color.muted,fontWeight:500}},label)))),
            h('tbody',null,data.records.map(item=>h('tr',{key:item.id},
              h('td',{style:leadCell},button(item.title,()=>run(()=>open(item.id)),busy),h('div',{className:'muted'},item.contact_name+' · '+(item.phone||'未留电话'))),
              h('td',{style:leadCell},leadStages[item.status]),
              h('td',{style:leadCell,className:item.next_follow_up&&item.next_follow_up<new Date().toLocaleDateString('sv-SE')&&['lead','prospect'].includes(item.status)?'danger':'muted'},item.next_follow_up||'未约定'),
              h('td',{style:leadCell},item.source||'来源待补',h('div',{className:'muted'},item.owner||'承办人待补'))
            )))
          )
        )
      )
    )
  }
  const freshConsultation=()=>({title:'',party_name:'',client_id:'',case_id:'',lead_id:'',topic:'',channel:'',minutes:'',consulted_on:new Date().toLocaleDateString('sv-SE'),quoted_fee:'',planned_payment_status:'pending',initial_received_on:'',notes:''})
  function ConsultationApplication({navigationTarget,onNavigateApplication}={}) {
    const [rows,setRows]=useState([]),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[caseId,setCaseId]=useState('')
    const [selected,setSelected]=useState(null),[form,setForm]=useState(null),[closing,setClosing]=useState(null),[receiving,setReceiving]=useState(null)
    const [clients,setClients]=useState([]),[cases,setCases]=useState([]),[leads,setLeads]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const listRequest=useRef(0),detailRequest=useRef(0)
    const refresh=async()=>{const seq=++listRequest.current,q=new URLSearchParams({q:query,status});if(caseId)q.set('case_id',caseId==='__none__'?'':caseId);const value=await api('/consultations?'+q);if(seq===listRequest.current){setRows(value.records);if(value.partial?.fee)setError(value.partial.fee)}}
    const open=async(id)=>{const seq=++detailRequest.current;setSelected(null);setForm(null);setClosing(null);setReceiving(null);setError('');setNotice('');const value=await api('/consultations/item?id='+encodeURIComponent(id));if(seq===detailRequest.current)setSelected(value)}
    const run=async(action)=>{setBusy(true);setError('');try{await action()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{refresh().catch(e=>setError(e.message))},[query,status,caseId])
    useEffect(()=>{Promise.all([api('/clients?limit=500'),api('/workbench/cases'),api('/leads')]).then(([roster,matters,sources])=>{setClients(roster.clients);setCases(matters.cases);setLeads(sources.records)}).catch(e=>setError(e.message))},[])
    useEffect(()=>{if(navigationTarget?.sourceId)run(()=>open(navigationTarget.sourceId))},[navigationTarget])
    const reset=()=>{detailRequest.current++;setSelected(null);setForm(null);setClosing(null);setReceiving(null);setError('');setNotice('')}
    const edit=(row)=>{setForm({...row,quoted_fee:row.quoted_fee_cents===''?'':money(row.quoted_fee_cents),minutes:row.minutes===null?'':String(row.minutes)});setClosing(null);setReceiving(null);setError('')}
    const save=()=>run(async()=>{if(form.minutes!==''&&!/^\d+$/.test(form.minutes))throw Error('咨询时长请填非负整数分钟');const value=await api('/consultations/save',{...form,quoted_fee_cents:form.quoted_fee===''?'':centsTextOf(form.quoted_fee,'咨询费'),minutes:form.minutes===''?null:Number(form.minutes),...(form.id?{expectedRevision:form.revision}:{})});setForm(null);setSelected(value);await refresh();setNotice('咨询记录已保存到本机')})
    const close=(closedOn)=>run(async()=>{const value=await api('/consultations/close',{id:selected.consultation.id,expectedRevision:selected.consultation.revision,closed_on:closedOn});setSelected(value);setClosing(null);await refresh();setNotice(value.partial?.fee||(value.fee_created?'咨询已结案，费用已登记':'已核对既有咨询费用，未重复入账'))})
    const changePayment=(next,date)=>run(async()=>{const value=await api('/consultations/fee-state',{id:selected.consultation.id,expectedFeeRevision:selected.fee.revision,status:next,received_on:date});setSelected(value);setReceiving(null);await refresh();setNotice('咨询费用收付已更新，营收使用同一台账')})
    const navigate=(page,target)=>{if(!onNavigateApplication||onNavigateApplication(page,target)===false)setError('关联页面未就绪，请稍后重试；已保存的来源关联不变。')}
    const field=(label,key,type='text',required=false,disabled=false)=>h('label',null,label,h('input',{'aria-label':label,type,required,disabled,value:form[key]??'',onChange:e=>setForm({...form,[key]:e.target.value})}))
    const select=(label,key,records,disabled=false,onSelected)=>h('label',null,label,h('select',{'aria-label':label,value:form[key],disabled,onChange:e=>setForm({...form,[key]:e.target.value,...(onSelected?onSelected(e.target.value):{})})},h('option',{value:''},'暂不关联'),records.map(record=>h('option',{key:record.id,value:record.id},(record.name||record.title)+' · '+record.id.slice(-6)))))
    const current=selected?.consultation,fee=selected?.fee
    return h('section',{className:'jc-leads','data-consultations-workbench':true},h('style',null,leadStyles),h('header',{className:'actions',style:{justifyContent:'space-between'}},h('div',null,h('h1',null,'法律咨询'),h('p',{className:'muted'},'记录咨询事项，结案后沿唯一费用台账跟踪实际收付。')),h('div',{className:'actions'},button('刷新咨询',()=>run(refresh),busy),button('新建咨询',()=>{reset();setForm({...freshConsultation(),case_id:caseId&&caseId!=='__none__'?caseId:''})},busy,{style:primaryControl}))),error&&h('p',{role:'alert',className:'danger'},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:960}},h('h2',null,form.id?'编辑咨询':'登记咨询'),h('div',{className:'fields'},field('咨询标题','title','text',true),field('咨询当事人','party_name','text',true),
        select('关联当事人档案','client_id',clients,form.status==='closed',id=>{const client=clients.find(item=>item.id===id);return client?{party_name:client.name}:{}}),select('关联案件','case_id',cases,form.status==='closed'),select('关联案源线索','lead_id',leads,form.status==='closed'),field('咨询日期（未登记可留空）','consulted_on','date'),field('咨询渠道','channel'),field('咨询时长（分钟，可留空）','minutes'),field('约定咨询费（元，免费请填0）','quoted_fee','text',false,form.status==='closed'),
        h('label',null,'结案前收付登记',h('select',{'aria-label':'结案前收付登记',value:form.planned_payment_status,disabled:form.status==='closed',onChange:e=>setForm({...form,planned_payment_status:e.target.value,initial_received_on:e.target.value==='received'?form.initial_received_on||new Date().toLocaleDateString('sv-SE'):''})},h('option',{value:'pending'},'待收'),h('option',{value:'received'},'已收'))),form.planned_payment_status==='received'&&field('咨询费实际到账日','initial_received_on','date',true,form.status==='closed'),field('咨询主题','topic'),h('label',{style:{gridColumn:'1/-1'}},'咨询记录',h('textarea',{'aria-label':'咨询记录',rows:5,value:form.notes,onChange:e=>setForm({...form,notes:e.target.value})}))),
        h('p',{className:'muted'},form.status==='closed'?'结案时报价与关联保留原记录，当前实际金额和收付以费用台账为准，可从详情打开台账修改。':'未结案记录不进入费用台账。咨询日期可如实留空；结案入账需明确金额、收付及实际结案日期。'),h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存咨询'),button('取消咨询编辑',()=>{setForm(null);setError('');setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'actions'},button('返回咨询列表',reset,busy),button('编辑咨询',()=>edit(current),busy)),h('h2',null,current.title),h('p',null,`${current.party_name} · ${current.status==='closed'?'已结案':'办理中'} · 咨询日期 ${current.consulted_on||'未登记'}`),h('p',{className:'muted'},`${current.channel||'渠道未登记'} · ${current.minutes===null?'时长未登记':current.minutes+'分钟'}`),current.topic&&h('p',null,current.topic),current.notes&&h('p',{style:{whiteSpace:'pre-wrap'}},current.notes),
        h('div',{className:'actions'},current.case_id&&button('打开咨询关联案件',()=>navigate('juscite-cases-workbench',{caseId:current.case_id}),busy),current.lead_id&&button('打开咨询关联线索',()=>navigate('case-leads',{sourceId:current.lead_id}),busy)),
        h(WorkpackPanel,{ownerType:'consultation',ownerId:current.id,key:'cwp-'+current.id,onNavigateApplication}),
        current.status==='open'?h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'结案入账'),h('p',null,current.quoted_fee_cents===''?'咨询费尚未确认':`当前报价 ${money(current.quoted_fee_cents)}元 · ${current.planned_payment_status==='received'?'已登记到账 '+current.initial_received_on:'待收'}`),!closing&&button('结案并登记费用',()=>setClosing({date:new Date().toLocaleDateString('sv-SE')}),busy),closing&&h('form',{onSubmit:e=>{e.preventDefault();close(closing.date)},style:{maxWidth:500}},h('label',null,'实际咨询结案日',h('input',{'aria-label':'实际咨询结案日',type:'date',required:true,value:closing.date,onChange:e=>setClosing({date:e.target.value})})),h('p',{className:'muted'},'费用发生日按此实际结案入账日；实收仍按实际到账日。重复确认沿同一来源核对，不再新增费用。'),h('div',{className:'actions'},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认结案入账'),button('取消咨询结案',()=>setClosing(null),busy)))):
        h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'实际咨询费用'),h('p',{className:'muted'},'实际结案日 '+current.closed_on+'；咨询日期缺失不按登记时间猜测。'),selected.partial?.fee&&h('p',{className:'danger'},selected.partial.fee),fee?h('div',null,h('p',{'aria-label':'咨询实际费用'},`${money(fee.amount_cents)}元 · ${fee.status==='received'?'已收，到账日 '+fee.received_on:'待收'}`),h('div',{className:'actions'},button('打开咨询费用台账',()=>navigate('juscite-revenue',{sourceId:fee.id,caseId:fee.case_id}),busy),fee.status==='received'?button('改为咨询费待收',()=>changePayment('pending'),busy):button('登记咨询费到账',()=>setReceiving({date:new Date().toLocaleDateString('sv-SE')}),busy))):current.fee_sync!=='deleted'&&button('重试咨询入账',()=>close(current.closed_on),busy),
          receiving&&h('form',{onSubmit:e=>{e.preventDefault();changePayment('received',receiving.date)},style:{maxWidth:500,marginTop:16}},h('label',null,'确认咨询费到账日',h('input',{'aria-label':'确认咨询费到账日',type:'date',required:true,value:receiving.date,onChange:e=>setReceiving({date:e.target.value})})),h('div',{className:'actions',style:{marginTop:12}},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认咨询费到账'),button('取消咨询收付',()=>setReceiving(null),busy))))):
      h('div',null,h('div',{className:'fields',style:{maxWidth:960}},h('label',null,'搜索咨询',h('input',{'aria-label':'搜索咨询',placeholder:'标题 / 当事人 / 主题 / 记录',value:query,onChange:e=>setQuery(e.target.value)})),h('label',null,'咨询状态',h('select',{'aria-label':'咨询状态',value:status,onChange:e=>setStatus(e.target.value)},h('option',{value:''},'全部状态'),h('option',{value:'open'},'办理中'),h('option',{value:'closed'},'已结案'))),h('label',null,'咨询案件范围',h('select',{'aria-label':'咨询案件范围',value:caseId,onChange:e=>{setRows([]);setCaseId(e.target.value)}},h('option',{value:''},'全部案件及未关联'),h('option',{value:'__none__'},'未关联案件'),cases.map(item=>h('option',{key:item.id,value:item.id},item.title))))),
        rows.length?h('div',{style:{overflowX:'auto',marginTop:20}},h('table',{'aria-label':'咨询记录表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['咨询事项 / 当事人','日期 / 状态','咨询费用','关联案件'].map(label=>h('th',{key:label,style:{...leadCell,color:color.muted,fontWeight:500}},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'muted'},row.party_name)),h('td',{style:leadCell},row.consulted_on||'日期未登记',h('div',{className:'muted'},row.status==='closed'?'已结案':'办理中')),h('td',{style:leadCell},row.fee?`${money(row.fee.amount_cents)}元 · ${row.fee.status==='received'?'已收':'待收'}`:row.status==='closed'?'台账待复核':row.quoted_fee_cents===''?'报价未确认':`报价${money(row.quoted_fee_cents)}元，未入账`),h('td',{style:leadCell},row.case_id?cases.find(item=>item.id===row.case_id)?.title||'关联案件暂不可读':'未关联案件')))))):h('p',{className:'muted',style:{marginTop:24}},'当前范围还没有咨询记录，可点击“新建咨询”登记。')))
  }
  function ProjectHandoff({project,services}){
    const [data,setData]=useState(null),[form,setForm]=useState({}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState('')
    const fields={assignee:'负责人',cc:'抄送人',condition:'条件期限（未满足不换算）',due:'已确认截止日',blocker:'停滞原因',next:'下一动作',contact:'联系人',confirmVia:'未确认项与确认方式',controls:'外发或收权要求（只记录）',docId:'成果文书 ID',revision:'成果版本',basis:'完成依据'}
    const update=(k,v)=>setForm({...form,[k]:v})
    async function act(action,extra={}){
      setBusy(true);setMessage('');setPreview('')
      try{
        const projectTask={...extra,action,caseId:project.case_id,projectId:project.id,revision:Number(extra.revision)}
        const r=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-butler/tasks','POST',JSON.stringify({projectTask}))
        const v=JSON.parse(r.body)
        if(!r.ok)throw Error(v.message||'无法读取或更新项目任务')
        if(action==='open')setPreview(v.document.title+' · v'+v.document.revision+'\n'+v.document.content)
        else{setData(v);setForm({});if(action==='import')setMessage('已按来源核对，同一事项不重复导入、不覆盖已有任务。')}
      }catch(error){setMessage(error.message);setData(null)}finally{setBusy(false)}
    }
    const summary=t=>[t.title+' · '+({done:'已完成（人工确认）',queued:'待跟进',cancelled:'已取消'}[t.status]||t.status),
      '来源事项 '+t.serviceId,...Object.entries(fields).filter(([k])=>!((k==='due'&&t.condition)||(k==='condition'&&t.due))).map(([k,label])=>label+'：'+(t[k]||'待确认'))].join('\n')
    return h('section',{'aria-label':'任务与交接'},h('h3',null,'任务与交接'),
      button(data?'刷新交接':'查看项目任务',()=>act('list'),busy),
      message&&h('p',{role:'status'},message),
      data&&h(React.Fragment,null,
        h('p',null,'已完成 '+data.completed+' / '+data.total+'（不含取消）。抄送不计分工，消息仅生成草稿。'),
        button('生成交接单',()=>setPreview([project.title,...data.tasks.map(summary)].join('\n\n')),busy),
        data.tasks.map(t=>h('article',{key:t.id},h('pre',{style:{whiteSpace:'pre-wrap'}},summary(t)),
          t.docId&&button('打开成果 · '+t.docTitle+' v'+t.revision,()=>act('open',{id:t.id}),busy),
          t.status!=='cancelled'&&button('编辑交接',()=>setForm(t),busy),
          button('生成通知或催办稿',()=>setPreview('未发送 · '+(t.assignee||'负责人待确认')+'，请核对：\n'+summary(t)),busy))),
        h('fieldset',{disabled:busy},h('legend',null,form.id?'更新任务':'从服务事项导入'),
          h('select',{'aria-label':'来源事项',value:form.serviceId||'',disabled:!!form.id,onChange:e=>update('serviceId',e.target.value)},
            h('option',{value:''},'选择来源事项'),services.map(s=>h('option',{key:s.id,value:s.id},s.title))),
          h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:8}},
            Object.entries(fields).map(([k,label])=>h('label',{key:k},label,h('input',{type:k==='due'?'date':k==='revision'?'number':'text',style:{...control,width:'100%'},value:form[k]||'',onChange:e=>update(k,e.target.value)})))),
          button(form.id?'保存交接':'导入事项',()=>act(form.id?'revise':'import',form),busy||!form.serviceId),
          form.id&&form.status!=='done'&&button('人工确认已完成',()=>act('revise',{...form,done:true,confirmed:true}),busy),
          form.id&&button('取消编辑',()=>setForm({}),busy))),
      preview&&h('pre',{style:{whiteSpace:'pre-wrap',maxHeight:350,overflow:'auto'}},preview))
  }

  // P13-W52（K0449）：项目详情计数条——邮件线程真实计数；读不到的域显示「未读取（原因）」不显示 0。
  function NonlitCounts({ projectId }) {
    const [counts,setCounts]=useState(null),[error,setError]=useState('')
    useEffect(()=>{let alive=true;(async()=>{try{const value=await api('/nonlit/counts?id='+encodeURIComponent(projectId));if(alive)setCounts(value.counts??value)}catch(e){if(alive)setError(e.message)}})();return()=>{alive=false}},[projectId])
    const cell=(key,row)=>row&&row.available
      ?h('span',{'data-nonlit-count':key},'邮件线程 '+(row.total??0)+' 条')
      :h('span',{'data-nonlit-count':'unread-'+key,title:(row&&row.reason)||''},'未读取（'+((row&&row.reason)||'原因未给出')+'）')
    return h('div',{'data-nonlit-counts':true,style:{display:'flex',gap:12,flexWrap:'wrap',margin:'8px 0'}},
      error?h('span',{role:'alert',style:{color:color.danger}},'计数未读取（'+error+'）')
        :counts?[cell('mailThreads',counts.mailThreads),cell('documents',counts.documents),cell('matrices',counts.matrices)]
        :h('span',{className:'nonlit-muted'},'正在读取关联计数…'))
  }

  // P13-W52（K0450）：项目会话块——只列真实绑定（case_threads kind='project'，源聊天正文
  // 仍在现 R thread 主档，不把 workspace 线程猜归此项目）；R 侧已删的绑定行标记缺失并可
  // 解除关系；绑定需输入真实会话 ID（服务端核 R 侧存在）；解绑只删绑定行，项目主档不动。
  function ProjectThreadsPanel({ projectId }) {
    const [threads,setThreads]=useState(null),[threadId,setThreadId]=useState('')
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const list=async()=>{
      const rows=((await api('/threads/list?caseId='+encodeURIComponent(projectId)+'&kind=project')).threads)||[]
      // R 侧存在性逐行核对（/v1/threads/:id 404 = 源会话已删，绑定行标 missing）。
      const request=window.jusciteRuntimeRequest||window.dsGui.runtimeRequest
      setThreads(await Promise.all(rows.map(async row=>{
        let missing=false
        try { const response=await request('/v1/threads/'+encodeURIComponent(row.thread_id),'GET'); missing=!response.ok && response.status===404 }
        catch { missing=false }
        return {...row,missing}
      })))
    }
    useEffect(()=>{run(list)},[projectId])
    const bind=()=>run(async()=>{await api('/threads/bind',{threadId:threadId.trim(),caseId:projectId,kind:'project'});setThreadId('');await list();setNotice('已绑定项目会话')})
    const unbind=row=>run(async()=>{await api('/threads/unbind',{threadId:row.thread_id,caseId:projectId,kind:'project'});await list();setNotice('已解除会话关系（项目主档不变）')})
    const rowText=row=>(row.title||'未命名会话')+' · '+row.thread_id+(row.missing?'（源会话已删，缺失关系）':row.archived?'（已归档）':'')
    return h('section',{'data-project-threads':true,style:{border:'1px solid var(--ds-border)',borderRadius:6,padding:12,margin:'12px 0'}},
      h('h3',{style:{margin:'0 0 6px',fontSize:14}},'项目会话'),
      h('div',{className:'nonlit-actions'},
        h('input',{'aria-label':'当前会话 ID',placeholder:'当前会话 ID（threadId）',value:threadId,onChange:e=>setThreadId(e.target.value),style:{...control,width:220}}),
        button('绑定当前会话',bind,busy||!threadId.trim())),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      threads===null?h('p',{className:'nonlit-muted'},'正在读取项目会话…')
        :threads.length===0?h('p',{className:'nonlit-muted'},'本项目还没有绑定的会话。')
        :h('ul',null,threads.map(row=>h('li',{key:row.id,'data-project-thread':row.thread_id,'data-thread-missing':row.missing?'true':'false',className:'nonlit-actions'},
          h('span',null,rowText(row)),
          button(row.missing?'解除关系':'解绑',()=>unbind(row),busy,{'data-unbind-thread':row.thread_id})))))
  }

  // P13-W52（C014）：派生产物陈旧标注——/analysis/stale 按 requestId 对齐；stale:true 黄标
  // 「原输入已变化」+原因；stale:null 灰标「未核」；stale:false 无标。刷新是显式动作
  // （用户点按钮走现复核重跑路径），无自动重算，旧结果行仍可回查。
  function StaleMarkChip({ mark, onRefresh, busy }) {
    if (!mark || mark.stale === false) return null
    return h('span',{className:'jd-actions','data-stale-chip':mark.stale===true?'stale':'unchecked',style:{display:'inline-flex',gap:6,alignItems:'center'}},
      mark.stale===true
        ?h('span',{style:{background:'#fff3b0',color:'#6b5300',padding:'1px 6px',borderRadius:4}},'原输入已变化'+(mark.reason?' · '+mark.reason:''))
        :h('span',{style:{background:'#eef0f3',color:'#6b7280',padding:'1px 6px',borderRadius:4}},'未核'+(mark.reason?' · '+mark.reason:'')),
      mark.stale===true&&button('刷新此产物',()=>onRefresh&&onRefresh(),busy,{'data-refresh-run':true}))
  }

  // P07-W08（N001–N014 / K0132 / K0187）：非诉项目/咨询通用 12 类工作包面板
  function WorkpackPanel({ ownerType = 'project', ownerId = '', onNavigateApplication } = {}) {
    const [kinds, setKinds] = useState([])
    const [workpacks, setWorkpacks] = useState([])
    const [activeId, setActiveId] = useState('')
    const [newKind, setNewKind] = useState('scope_confirmation')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      if (!ownerId) return
      const [kRes, wRes] = await Promise.all([
        api('/nonlit/workpacks/kinds'),
        api(`/nonlit/workpacks?owner_type=${encodeURIComponent(ownerType)}&owner_id=${encodeURIComponent(ownerId)}`),
      ])
      setKinds(kRes.kinds || [])
      const list = wRes.workpacks || []
      setWorkpacks(list)
      if (list.length && !activeId) setActiveId(list[0].id)
    }
    useEffect(() => { run(load) }, [ownerType, ownerId])
    const active = workpacks.find((w) => w.id === activeId) || null
    const createWp = () => run(async () => {
      const res = await api('/nonlit/workpacks/create', { owner_type: ownerType, owner_id: ownerId, kind: newKind })
      await load()
      setActiveId(res.workpack.id)
      setNotice(`已建立工作包：${res.workpack.title}`)
    })
    const saveRows = (wp, nextRows) => run(async () => {
      const res = await api('/nonlit/workpacks/rows', { id: wp.id, rows: nextRows, expectedRevision: wp.revision })
      setWorkpacks((prev) => prev.map((it) => (it.id === wp.id ? res.workpack : it)))
      setNotice('工作包行已保存')
    })
    const suggest = (wp) => run(async () => {
      const res = await api('/nonlit/workpacks/suggest', { id: wp.id, prompt: '' })
      setWorkpacks((prev) => prev.map((it) => (it.id === wp.id ? res.workpack : it)))
      setNotice('已生成 AI 候选行（需人工采纳才转正式行）')
    })
    return h('section', { 'data-p07-w08-workpacks': true, style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 12, margin: '12px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '工作包（12 类）'),
      h('div', { className: 'nonlit-actions' },
        h('select', { 'aria-label': '选择工作包类型', value: newKind, onChange: (e) => setNewKind(e.target.value), style: control },
          (kinds.length ? kinds : [{ kind: 'scope_confirmation', title: '顾问事项受理与服务范围确认' }]).map((k) => h('option', { key: k.kind, value: k.kind }, `${k.title}（${k.recordId || k.kind}）`))),
        button('新建工作包', createWp, busy || !ownerId),
        active && button('AI 建议候选', () => suggest(active), busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      workpacks.length > 0 && h('div', { className: 'nonlit-actions', style: { marginTop: 8 } },
        workpacks.map((w) => button(`${w.title}（r${w.revision}）`, () => setActiveId(w.id), busy, { 'data-workpack-tab': w.kind, style: activeId === w.id ? { fontWeight: 700 } : {} }))),
      active && h('div', { style: { marginTop: 8, overflowX: 'auto' } },
        h('div', { className: 'nonlit-actions' },
          button('新增一行', () => saveRows(active, [...(active.rows || []), { status: 'draft' }]), busy)),
        h('table', { 'aria-label': active.title, style: { width: '100%', borderCollapse: 'collapse', marginTop: 6 } },
          h('thead', null, h('tr', null, [...(active.columns || []).map((c) => h('th', { key: c.key, style: leadCell }, c.label)), h('th', { key: '_op', style: leadCell }, '操作')])),
          h('tbody', null, (active.rows || []).map((row, idx) => h('tr', { key: row.id || idx, 'data-row-status': row.status || '' },
            (active.columns || []).map((c) => h('td', { key: c.key, style: leadCell },
              String(row[c.key] ?? ''),
              row.sources && c.key === 'courier_id' && row.sources.courier && !row.sources.courier.available && h('span', { style: { color: color.danger, marginLeft: 4 } }, '来源已移除'))),
            h('td', { style: leadCell },
              row.status === 'candidate' && h('span', { 'data-candidate-badge': 'true', style: { marginRight: 6, padding: '1px 4px', border: '1px solid #b8860b' } }, 'candidate'),
              row.status === 'candidate' && button('采纳', () => {
                const next = [...active.rows]; next[idx] = { ...row, status: 'confirmed' }; saveRows(active, next)
              }, busy),
              row.status === 'candidate' && button('驳回', () => saveRows(active, active.rows.filter((_, i) => i !== idx)), busy),
              button('删除行', () => saveRows(active, active.rows.filter((_, i) => i !== idx)), busy))))))))
  }

  function NonlitApplication({navigationTarget,onNavigateApplication,onAskAgent,pendingIntent,ackApplicationIntent,runApplicationIntent}={}) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[service,setService]=useState(null)
    const [cases,setCases]=useState([]),[clients,setClients]=useState([]),[query,setQuery]=useState(''),[kind,setKind]=useState(''),[status,setStatus]=useState(''),[caseId,setCaseId]=useState(navigationTarget?.caseId||'')
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    // P04-W03（A0021）：合同请求分诊「按分诊结果建审查」跳转——tier=full 的请求带默认字段
    // 打开创建审查表单（launchDraft 经 prop 传给 ContractReviewApplication，用后即清）。
    const [launchDraft,setLaunchDraft]=useState(null)
    const [openedReview,setOpenedReview]=useState(null)
    // P04-W04（A0104）：NonlitApplication 内新 tab——「立场规则库」子区（库列表/rung 编辑/
    // 提取/fit 报告/偏差与提案闭环面板）。
    const [pbView,setPbView]=useState(false)
    const [activeSection,setActiveSection]=useState('workpacks')
    const run=async(fn)=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>{const result=await api('/nonlit');setRows(result.records)}
    const open=async(id)=>{setSelected(null);setForm(null);setService(null);setSelected(await api('/nonlit/item?id='+encodeURIComponent(id)))}
    useEffect(()=>{run(async()=>{await refresh();const [a,b]=await Promise.all([api('/workbench/cases'),api('/clients')]);setCases(a.cases);setClients(b.clients);if(navigationTarget?.sourceId)await open(navigationTarget.sourceId)})},[])
    useEffect(()=>{if(navigationTarget?.sourceId && !pendingIntent)run(()=>open(navigationTarget.sourceId));if(navigationTarget?.caseId)setCaseId(navigationTarget.caseId)},[navigationTarget])
    useEffect(() => {
      if (!pendingIntent) return
      runApplicationIntent?.(pendingIntent, () => {
        const { id, kind, payload } = pendingIntent
        void run(async () => {
          try {
            if (kind !== 'openReviewSub') throw new Error('非诉项目页不支持此动作')
            if (typeof payload.reviewId !== 'string' || !payload.reviewId) throw new Error('缺少合同审查编号')
            const value = await api('/nonlit/reviews/item?id=' + encodeURIComponent(payload.reviewId))
            const projectId = value.review?.project_id
            if (!projectId || (payload.projectId && projectId !== payload.projectId)) throw new Error('审查记录不属于所选项目')
            await open(projectId)
            setPbView(false)
            setOpenedReview(value)
          } finally { ackApplicationIntent?.(id) }
        })
      })
    }, [pendingIntent])
    const blank=()=>({title:'',party_name:'',client_id:'',case_id:caseId==='__none__'?'':caseId,kind:'nonlit',status:'active',owner:'',scope:'',notes:'',started_on:'',ended_on:''})
    const edit=record=>{setError('');setNotice('');setForm({...record});setService(null)}
    const save=()=>run(async()=>{const value=await api('/nonlit/save',{...form,...(form.id?{expectedRevision:form.revision}:{})});setSelected(value);setForm(null);await refresh();setNotice('非诉项目已保存')})
    const saveService=()=>run(async()=>{const value=await api('/nonlit/services/save',{...service,project_id:selected.project.id,minutes:service.minutes===''?null:Number(service.minutes),...(service.id?{expectedRevision:service.revision}:{})});setSelected(value);setService(null);setNotice('服务记录已保存')})
    const input=(label,key,type='text')=>h('label',null,label,h('input',{'aria-label':label,type,value:form[key],onChange:e=>setForm({...form,[key]:e.target.value})}))
    const select=(label,key,values)=>h('label',null,label,h('select',{'aria-label':label,value:form[key],onChange:e=>setForm({...form,[key]:e.target.value})},values.map(([value,label])=>h('option',{key:value,value},label))))
    const visible=rows.filter(row=>(!kind||row.kind===kind)&&(!status||row.status===status)&&(!caseId||row.case_id===(caseId==='__none__'?'':caseId))&&(!query||[row.title,row.party_name,row.owner,row.scope].some(v=>v.toLowerCase().includes(query.toLowerCase()))))
    const kinds={advisory:'常年顾问',nonlit:'非诉项目'},states={active:'办理中',closed:'已结束',archived:'已归档'},serviceStates={open:'待办理',done:'已完成',cancelled:'已取消'}
    return h('section',{'data-nonlit-workbench':true,style:{padding:24,height:'100%',overflow:'auto',color:color.text,background:color.background,fontSize:13}},
      h('style',null,'.nonlit-form{max-width:980px;display:grid;gap:16px}.nonlit-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.nonlit-form label{display:grid;gap:6px}.nonlit-form input,.nonlit-form select,.nonlit-form textarea{font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px;box-sizing:border-box;width:100%}.nonlit-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.nonlit-muted{color:var(--ds-text-muted)}'),
      h('header',{className:'nonlit-actions',style:{justifyContent:'space-between',marginBottom:20}},h('div',null,h('h1',{style:{margin:0,fontSize:22}},'非诉与顾问'),h('p',{className:'nonlit-muted'},'项目、服务记录与合同审查')),h('div',{className:'nonlit-actions'},button(pbView?'返回项目列表':'立场规则库',()=>{setPbView(v=>!v);setError('');setNotice('')},busy,{'data-playbooks-tab':true,style:pbView?primaryControl:{}}),button('新建非诉项目',()=>{setPbView(false);edit(blank())},busy,{style:pbView?{}:primaryControl}))),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      /* P04-W04（A0104/A0150/A0151/A0152/A0096/A0097）：立场规则库子区（tab 内容）。 */
      pbView?h(PlaybookLibraryPanel):
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();save()}},h('h2',null,form.id?'编辑非诉项目':'新建非诉项目'),h('div',{className:'nonlit-fields'},input('项目名称','title'),input('服务对象','party_name'),select('项目类别','kind',Object.entries(kinds)),select('项目状态','status',Object.entries(states)),input('项目承办人','owner'),select('项目关联当事人','client_id',[['','未关联档案'],...clients.map(row=>[row.id,row.name])]),select('项目关联案件','case_id',[['','未关联案件'],...cases.map(row=>[row.id,row.title])]),input('服务开始日','started_on','date'),input('服务结束日','ended_on','date')),
        h('label',null,'服务范围',h('textarea',{'aria-label':'服务范围',rows:4,value:form.scope,onChange:e=>setForm({...form,scope:e.target.value})})),h('label',null,'项目备注',h('textarea',{'aria-label':'项目备注',rows:3,value:form.notes,onChange:e=>setForm({...form,notes:e.target.value})})),h('p',{className:'nonlit-muted'},'日期未登记可留空，服务记录保留在本项目。费用通过营收台账登记。'),
        /* P04-W07（A0301）：用工分类入口——未开工/已开工切换+逐因素输入，经现壳侧会话执行
           worker-classification 方法（前瞻建议与既往责任分输出；无源测试标 UNKNOWN）。 */
        h(WorkerClassificationPanel,{key:'worker-classification',onAskAgent}),
        h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存非诉项目'),button('取消项目编辑',()=>{setForm(null);setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},button('返回项目列表',()=>{setSelected(null);setService(null)},busy),button('编辑非诉项目',()=>edit(selected.project),busy),selected.project.case_id&&button('打开项目关联案件',()=>{if(!onNavigateApplication?.('juscite-cases-workbench',{caseId:selected.project.case_id}))setError('关联案件入口暂不可用')},busy)),h('h2',null,selected.project.title),h('p',null,`${selected.project.party_name} · ${kinds[selected.project.kind]} · ${states[selected.project.status]}`),h('p',{className:'nonlit-muted'},`服务期间 ${selected.project.started_on||'未登记'} 至 ${selected.project.ended_on||'未登记'} · ${selected.project.owner||'承办人未登记'}`),h('p',{style:{whiteSpace:'pre-wrap'}},selected.project.scope),h('p',{style:{whiteSpace:'pre-wrap'}},selected.project.notes),
        h(NonlitCounts,{projectId:selected.project.id,key:'counts-'+selected.project.id}),
        Array.isArray(selected.nav?.sections)&&h('nav',{'aria-label':'项目详情分流','data-nonlit-nav':true,style:{display:'flex',gap:8,flexWrap:'wrap',margin:'8px 0'}},
          selected.nav.sections.map(sec=>button(sec.label,()=>setActiveSection(sec.key),false,{'data-nav-section':sec.key,style:activeSection===sec.key?primaryControl:{}}))),
        h(WorkpackPanel,{ownerType:'project',ownerId:selected.project.id,key:'wp-'+selected.project.id,onNavigateApplication}),
        !selected.project.case_id&&h('section',{'data-pure-nonlit-links':true,style:{margin:'8px 0',padding:8,border:'1px solid var(--ds-border)',borderRadius:6}},
          h('strong',null,'纯非诉项目关联（案号可空，解除不删文书）'),
          h('div',null,`已关联文书 ${(selected.links?.documents||[]).length} 份 · 已关联讨论 ${(selected.links?.threads||[]).length} 条`)),
        h(ProjectThreadsPanel,{projectId:selected.project.id,key:'threads-'+selected.project.id}),
        selected.project.case_id&&h(DiligencePanel,{project:selected.project,key:selected.project.id}),
        selected.project.case_id&&h(ProjectHandoff,{key:'handoff-'+selected.project.id+selected.project.case_id,project:selected.project,services:selected.services}),
        h('div',{className:'nonlit-actions',style:{marginTop:24}},h('h2',null,'服务记录'),button('登记服务',()=>setService({title:'',body:'',service_on:'',minutes:'',status:'open'}),busy)),
        service?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveService()}},h('div',{className:'nonlit-fields'},h('label',null,'服务事项',h('input',{'aria-label':'服务事项',required:true,value:service.title,onChange:e=>setService({...service,title:e.target.value})})),h('label',null,'实际服务日',h('input',{'aria-label':'实际服务日',type:'date',value:service.service_on,onChange:e=>setService({...service,service_on:e.target.value})})),h('label',null,'服务时长（分钟）',h('input',{'aria-label':'服务时长（分钟）',type:'number',min:0,step:1,value:service.minutes??'',onChange:e=>setService({...service,minutes:e.target.value})})),h('label',null,'服务状态',h('select',{'aria-label':'服务状态',value:service.status,onChange:e=>setService({...service,status:e.target.value})},Object.entries(serviceStates).map(([value,label])=>h('option',{key:value,value},label))))),h('label',null,'服务内容',h('textarea',{'aria-label':'服务内容',required:true,rows:5,value:service.body,onChange:e=>setService({...service,body:e.target.value})})),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存服务记录'),button('取消服务编辑',()=>{setService(null);setNotice('服务编辑已取消')},busy))):
        selected.services.length?h('div',{style:{overflowX:'auto'}},h('table',{'aria-label':'项目服务记录',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['事项与记录','日期 / 时长','状态','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.services.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.title),h('p',{style:{whiteSpace:'pre-wrap'}},row.body)),h('td',{style:leadCell},row.service_on||'日期未登记',h('p',null,row.minutes===null?'时长未登记':row.minutes+'分钟')),h('td',{style:leadCell},serviceStates[row.status]),h('td',{style:leadCell},button('编辑服务：'+row.title,()=>setService({...row}),busy))))))):h('p',{className:'nonlit-muted'},'还没有服务记录，点击“登记服务”保留办理过程。'),h(CompliancePanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'compliance-'+selected.project.id}),h(PostClosingPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'postclosing-'+selected.project.id}),h(DisclosureSchedulePanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'disclosure-'+selected.project.id}),h(InvestigationPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'investigation-'+selected.project.id}),h(ExpansionPanel,{projectId:selected.project.id,key:'expansion-'+selected.project.id}),h(DataRequestPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'datarequest-'+selected.project.id}),h(RenewalWindowPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'renewal-'+selected.project.id}),h(LeaveRegisterPanel,{projectId:selected.project.id,key:'leave-'+selected.project.id}),h(ContractIntakePanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'intake-'+selected.project.id,onLaunchReview:draft=>setLaunchDraft(draft)}),h(ContractReviewApplication,{projectId:selected.project.id,key:selected.project.id,initialDraft:launchDraft,onDraftConsumed:()=>setLaunchDraft(null),openedReview,onReviewConsumed:()=>setOpenedReview(null),onNavigateApplication}),
        /* P04-W07（A0335/A0338/A0341/N009）：合规与制度评估面板（五类 kind 结构化登记）+
           A0365 公司审批链入口（服务记录区；报告回填为 deliverable）。 */
        h(AssessmentsPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'assessments-'+selected.project.id,onAskAgent}),
        h(ApprovalChainPanel,{projectId:selected.project.id,caseId:selected.project.case_id,key:'approval-chain-'+selected.project.id,onAskAgent})):
      h('div',null,h('div',{className:'nonlit-actions'},h('input',{'aria-label':'搜索非诉项目',placeholder:'名称、对象、承办人、服务范围',value:query,onChange:e=>setQuery(e.target.value),style:{...control,flex:'1 1 240px'}}),h('select',{'aria-label':'筛选项目类别',value:kind,onChange:e=>setKind(e.target.value),style:control},h('option',{value:''},'全部类别'),Object.entries(kinds).map(([value,label])=>h('option',{key:value,value},label))),h('select',{'aria-label':'筛选项目状态',value:status,onChange:e=>setStatus(e.target.value),style:control},h('option',{value:''},'全部状态'),Object.entries(states).map(([value,label])=>h('option',{key:value,value},label))),h('select',{'aria-label':'非诉案件范围',value:caseId,onChange:e=>setCaseId(e.target.value),style:control},h('option',{value:''},'全部案件及未关联'),h('option',{value:'__none__'},'未关联案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title)))),
        visible.length?h('table',{'aria-label':'非诉项目表',style:{width:'100%',borderCollapse:'collapse',marginTop:16}},h('thead',null,h('tr',null,['项目 / 对象','类别 / 状态','承办人 / 期间'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,visible.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('p',null,row.party_name)),h('td',{style:leadCell},kinds[row.kind],h('p',{className:'nonlit-muted'},states[row.status])),h('td',{style:leadCell},row.owner||'未登记',h('p',{className:'nonlit-muted'},(row.started_on||'未登记')+' 至 '+(row.ended_on||'未登记'))))))):h('p',{className:'nonlit-muted',style:{marginTop:24}},'当前范围还没有非诉项目，可点击“新建非诉项目”登记。')))
  }
  // P04-W04（A0104/A0150/A0151/A0152/A0096/A0097）：立场规则库面板——库列表（五套内置
  // 只读+导入副本可改）、rung 梯级编辑（CAS 409 提示刷新、8000 字前端先拦）、「从当前
  // 文档提取」（预览不落库、人工命名确认才保存、取消无落库）、四态 fit 报告
  //（groupByVerdict 形态分组；unanchored 灰标；「在原文定位」链接点击提示待接）、
  // 签后偏差复盘与提案闭环（basis/one-off 批注、Accept 可编辑 diff、Reject 提示仅新
  // 样本再达标才重提）。路由面见 cases/playbooks.js mountPlaybooks。
  function PlaybookLibraryPanel() {
    const [items,setItems]=useState([]),[selected,setSelected]=useState(null),[rungs,setRungs]=useState([])
    const [tab,setTab]=useState('library'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const list=async()=>setItems((await api('/playbooks/list')).playbooks||[])
    useEffect(()=>{run(list)},[])
    const open=async id=>{const value=await api('/playbooks/item?id='+encodeURIComponent(id));setSelected(value);setRungs(value.rungs||[])}
    // 四态分组（ms-word-addin PlaybookFit.tsx groupByVerdict 形态）
    const FIT_GROUPS={within_standard:['达标（标准位）',{border:'1px solid #1a7f37',color:'#1a7f37'}],acceptable:['可接受',{border:'1px solid #1a7f37',color:'#1a7f37'}],fallback_used:['已用回退位',{border:'1px solid #b8860b',color:'#8a6d3b'}],not_addressed:['未覆盖',{border:'1px solid '+color.border,color:color.muted}]}
    const groupByVerdict=results=>{const by={within_standard:[],acceptable:[],fallback_used:[],not_addressed:[]};for(const row of results||[])(by[row.verdict]||by.not_addressed).push(row);return by}
    // fit 报告页独立状态（进入页时选 playbook；结果四态分组显示）
    const [fitPick,setFitPick]=useState(''),[fitDoc,setFitDoc]=useState({documentId:'',revision:''}),[fitResult,setFitResult]=useState(null)
    const runFit=()=>run(async()=>{
      const playbook=items.find(row=>row.id===fitPick)
      const detail=await api('/playbooks/item?id='+encodeURIComponent(fitPick))
      const result=await api('/playbooks/fit',{reviewId:'',playbookId:fitPick,expectedRevision:detail.playbook.revision,documentId:fitDoc.documentId.trim(),documentRevision:Number(fitDoc.revision)})
      setFitResult({...result,playbook})
    })
    // 提取页状态机（extract→preview→save；预览只在前端，保存才落库）
    const [extractDoc,setExtractDoc]=useState({documentId:'',revision:''}),[preview,setPreview]=useState(null),[extractForm,setExtractForm]=useState(null)
    const runPreview=()=>run(async()=>{
      const result=await api('/playbooks/extract/preview',{documentId:extractDoc.documentId.trim(),revision:Number(extractDoc.revision)})
      setPreview(result);setExtractForm(result.positions.map(row=>({...row,fallbacksText:(row.fallbacks||[]).join('\n')})))
      setNotice(result.extractedCount===0?'本次提取 0 条候选：无正式记录（预览即丢弃）。':'预览 '+result.extractedCount+' 条候选；未落库，逐条编辑并命名后才保存。')
    })
    const cancelPreview=()=>{setPreview(null);setExtractForm(null);setNotice('已取消提取：无任何落库。')}
    const saveExtract=()=>run(async()=>{
      const payload={name:extractForm.name,contractType:extractForm.contractType,jurisdiction:extractForm.jurisdiction,side:extractForm.side,
        sourceDocumentId:preview.documentId,sourceRevision:preview.revision,
        positions:extractForm.positions.map(row=>({clauseKey:row.clauseKey,title:row.title,standard:row.standard,fallbacks:(row.fallbacksText||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean),floor:row.floor}))}
      const saved=await api('/playbooks/extract/save',payload)
      setPreview(null);setExtractForm(null);await list();setNotice('已保存提取的 playbook：'+saved.playbook.name+'（rev 1，仅此一条新库记录）')
    })
    // rung 编辑器状态（选条款→梯级列表→加梯级表单）
    const [rungClause,setRungClause]=useState(''),[rungForm,setRungForm]=useState(null)
    const clausesOf=()=>{const seen=[];for(const row of rungs)if(!seen.includes(row.clause_key))seen.push(row.clause_key);return seen}
    const rungsOfClause=key=>rungs.filter(row=>row.clause_key===key)
    const addRung=()=>run(async()=>{
      if(!rungForm.text.trim())throw Error('梯级文本不可为空')
      if(rungForm.text.length>8000)throw Error('单条梯级文本不超过 8000 字（当前 '+rungForm.text.length+' 字），前端已拦截')
      try{
        await api('/playbooks/rung/add',{playbookId:selected.playbook.id,expectedRevision:selected.playbook.revision,clauseKey:rungClause,level:Number(rungForm.level),text:rungForm.text,when:rungForm.when.trim()?{when:rungForm.when.trim()}:{},floor:rungForm.floor,rationale:rungForm.rationale})
        await open(selected.playbook.id);setRungForm(null);setNotice('梯级已追加：只更新所选条款，其余条款与旧版本不变')
      }catch(e){if(e.message&&e.message.includes('409'))setNotice('版本冲突（409）：另一窗口已修改，请刷新后重试');throw e}
    })
    const saveBody=()=>run(async()=>{
      const result=await api('/playbooks/save',{id:selected.playbook.id,name:selected.playbook.name,bodyMd:selected.playbook.body_md,expectedRevision:selected.playbook.revision})
      setSelected(result);await open(selected.playbook.id);setNotice('副本正文已保存（rev '+result.playbook.revision+'）')
    })
    const clone=async id=>run(async()=>{const result=await api('/playbooks/save',{sourcePlaybookId:id});await list();setNotice('已另存导入副本：'+result.playbook.name+'（可编辑；内置原件保持只读）')})
    const remove=async id=>run(async()=>{await api('/playbooks/delete',{id});await list();if(selected?.playbook?.id===id){setSelected(null);setRungs([])}setNotice('已删除导入副本')})
    // 偏差与提案页状态
    const [debriefPick,setDebriefPick]=useState(''),[debriefWindow,setDebriefWindow]=useState({windowFrom:'',windowTo:''}),[debriefResult,setDebriefResult]=useState(null),[deviations,setDeviations]=useState([]),[proposals,setProposals]=useState([]),[editedChange,setEditedChange]=useState({})
    const runDebrief=()=>run(async()=>{const result=await api('/playbooks/debrief/run',{playbookId:debriefPick,windowFrom:debriefWindow.windowFrom,windowTo:debriefWindow.windowTo});setDebriefResult(result);setDeviations((await api('/playbooks/deviations?playbookId='+encodeURIComponent(debriefPick))).deviations||[]);setNotice(result.reused?'同版本窗口已跑过复盘：复用既有 run，不复制记录。':`复盘完成：分母 ${result.run.denominator.denominator} 份（待核 ${result.run.denominator.pendingExecution.length} 份不算已签）；偏差 ${result.deviations.length} 条`)})
    const loadProposals=async playbookId=>setProposals((await api('/playbooks/proposals?playbookId='+encodeURIComponent(playbookId))).proposals||[])
    const scanProposals=()=>run(async()=>{await api('/playbooks/proposals/scan',{playbookId:debriefPick});await loadProposals(debriefPick);setNotice('已按同条款同向阈值（5 条/滚动 12 个月，排除 one-off）确定性扫描')})
    const decide=(id,decision)=>run(async()=>{const payload={id,decision,decidedBy:'律师'};if(decision==='accept'){const change=editedChange[id];if(!change?.text?.trim())throw Error('接受提案须编辑可落库文本（editedChange.text）');payload.editedChange=change}
      const result=await api('/playbooks/proposals/decide',payload);await loadProposals(debriefPick);await open(debriefPick)
      setNotice(decision==='accept'?`提案已接受：同 CAS 写入新版本（rev ${result.playbookRevision}）`:(result.proposal.status==='rejected'?'已拒绝：策略未改；仅新样本再达标才会重提':'已搁置：策略未改'))})
    const annotate=(id,patch)=>run(async()=>{await api('/playbooks/deviation/annotate',{id,...patch});setDeviations((await api('/playbooks/deviations?playbookId='+encodeURIComponent(debriefPick))).deviations||[]);setNotice('偏差批注已保存')})
    const tabButton=(key,label)=>button(label,()=>setTab(key),busy,{'data-playbooks-subtab':key,style:tab===key?{fontWeight:700}:{}})
    return h('section',{'data-playbook-library':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:16}},
      h('div',{className:'nonlit-actions'},tabButton('library','库列表'),tabButton('extract','从当前文档提取'),tabButton('fit','fit 报告'),tabButton('debrief','偏差与提案')),
      h('p',{className:'nonlit-muted'},'五套内置立场规则原件只读（upstream-docs GPL-3.0 逐字节入库）；外国法/市场数值只作规则立场，不做中国强制法改写，也不自动插入 Delaware/EW 或 GBP 数值。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      tab==='library'?h('div',null,
        items.length?h('table',{'aria-label':'立场规则库列表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['名称','类型 / 法域 / 侧别','rev','来源'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,items.map(row=>h('tr',{key:row.id,'data-playbook-row':row.id},
          h('td',{style:leadCell},row.name,row.builtin?h('span',{'data-builtin-badge':true,style:{border:'1px solid '+color.border,borderRadius:4,padding:'0 6px',fontSize:12,marginLeft:6}},'内置'):h('span',{style:{border:'1px solid '+color.border,borderRadius:4,padding:'0 6px',fontSize:12,marginLeft:6,color:color.muted}},'导入副本'),
            row.bound_cases>0?h('span',{className:'nonlit-muted',style:{marginLeft:6}},'在用 '+row.bound_cases):null),
          h('td',{style:leadCell},`${row.contract_type} · ${row.jurisdiction} · ${row.side}`),
          h('td',{style:leadCell},'rev '+row.revision),
          h('td',{style:leadCell},h('span',{className:'nonlit-actions'},button('查看',()=>run(()=>open(row.id)),busy),
            row.builtin?button('另存为副本',()=>clone(row.id),busy):h('span',{className:'nonlit-actions'},row.bound_cases===0?button('删除',()=>remove(row.id),busy):null))))))):h('p',{className:'nonlit-muted'},'库为空。'),
        selected?h('div',{'data-playbook-detail':true,style:{marginTop:16,borderTop:`1px solid ${color.border}`,paddingTop:12}},
          h('div',{className:'nonlit-actions'},button('收起详情',()=>{setSelected(null);setRungForm(null)},busy),h('strong',null,selected.playbook.name+'（rev '+selected.playbook.revision+(selected.playbook.builtin?' · 内置只读':' · 导入副本可改')+'）')),
          h('details',null,h('summary',null,'查看原件全文（body_md，逐字节入库不丢字）'),h('pre',{'data-playbook-body':true,style:{whiteSpace:'pre-wrap',font:'inherit',maxHeight:320,overflow:'auto'}},selected.playbook.body_md)),
          selected.playbook.builtin?h('p',{className:'nonlit-muted'},'内置行只读：只可查看与另存为副本。'):h('div',{className:'nonlit-actions'},button('保存副本正文修改',saveBody,busy)),
          h('h3',null,'梯级条款（标准 → fallback1..N → 底线）'),
          clausesOf().map(key=>h('div',{key,'data-rung-clause':key,style:{marginBottom:12}},h('strong',null,key),h('ul',{style:{paddingLeft:18}},rungsOfClause(key).map(row=>h('li',{key:row.id,'data-rung-row':row.id},`${row.level===0?'标准':row.level<0?'底线':'fallback '+row.level}${row.disabled?'（已停用）':''}：${row.text.slice(0,80)}${row.text.length>80?'…':''}`,row.floor?'（底线标志）':'',row.when&&row.when.when?'（when：'+row.when.when.slice(0,60)+'）':''))),
            !selected.playbook.builtin&&button('给 '+key+' 加梯级',()=>{setRungClause(key);setRungForm({level:String((Math.max(0,...rungsOfClause(key).filter(row=>row.level>=1).map(row=>row.level))+1)||1),text:'',when:'',floor:false,rationale:''})},busy)),
          rungForm&&rungClause?h('form',{'data-rung-form':true,onSubmit:e=>{e.preventDefault();addRung()},style:{border:`1px solid ${color.border}`,borderRadius:8,padding:12,marginBottom:12}},h('strong',null,'给条款 '+rungClause+' 加梯级'),
            h('div',{className:'nonlit-fields',style:{marginTop:8}},h('label',null,'level（0=标准、1..N=fallback、-1=底线）',h('input',{'aria-label':'梯级 level',type:'number',step:1,value:rungForm.level,onChange:e=>setRungForm({...rungForm,level:e.target.value})})),
              h('label',null,'when 条件（可空）',h('input',{'aria-label':'梯级 when',value:rungForm.when,onChange:e=>setRungForm({...rungForm,when:e.target.value})})),
              h('label',null,'rationale（可空）',h('input',{'aria-label':'梯级 rationale',value:rungForm.rationale,onChange:e=>setRungForm({...rungForm,rationale:e.target.value})}))),
            h('label',null,'梯级文本（不超过 8000 字，超限前端先拦）',h('textarea',{'aria-label':'梯级文本',rows:5,value:rungForm.text,onChange:e=>setRungForm({...rungForm,text:e.target.value})})),
            h('label',{style:{display:'flex',gap:6,alignItems:'center'}},h('input',{type:'checkbox','aria-label':'底线标志',checked:rungForm.floor,onChange:e=>setRungForm({...rungForm,floor:e.target.checked})}),'标记为底线'),
            h('div',{className:'nonlit-actions',style:{marginTop:8}},h('button',{type:'submit',style:primaryControl,disabled:busy},'追加梯级（CAS）'),button('取消加梯级',()=>setRungForm(null),busy))):null))
        :null)
      :tab==='extract'?h('div',{style:{marginTop:12}},
        preview?null:h('div',null,h('label',null,'documentId（docs 文书库）',h('input',{'aria-label':'提取 documentId',value:extractDoc.documentId,onChange:e=>setExtractDoc({...extractDoc,documentId:e.target.value})})),
          h('label',null,'revision（冻结版本）',h('input',{'aria-label':'提取 revision',type:'number',min:1,value:extractDoc.revision,onChange:e=>setExtractDoc({...extractDoc,revision:e.target.value})})),
          h('div',{className:'nonlit-actions',style:{marginTop:8}},button('提取预览（走一次模型回合，不落库）',runPreview,busy,{'data-extract-preview':true,style:primaryControl}))),
        preview?h('div',{'data-extract-preview-table':true},
          h('p',{className:'nonlit-muted'},`来源 ${preview.documentId} rev ${preview.revision}；候选 ${preview.extractedCount} 条（预览态，未落库）。`),
          h('table',{style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['clauseKey','标题','标准立场','回退位（每行一条）','底线','逐字引用'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,extractForm.positions.map((row,index)=>h('tr',{key:index},
            h('td',{style:leadCell},h('input',{'aria-label':'候选 clauseKey',value:row.clauseKey,onChange:e=>setExtractForm(current=>({...current,positions:current.positions.map((item,i)=>i===index?{...item,clauseKey:e.target.value}:item)}))})),
            h('td',{style:leadCell},h('input',{'aria-label':'候选标题',value:row.title||'',onChange:e=>setExtractForm(current=>({...current,positions:current.positions.map((item,i)=>i===index?{...item,title:e.target.value}:item)}))})),
            h('td',{style:leadCell},h('textarea',{'aria-label':'候选标准立场',rows:2,value:row.standard||'',onChange:e=>setExtractForm(current=>({...current,positions:current.positions.map((item,i)=>i===index?{...item,standard:e.target.value}:item)}))})),
            h('td',{style:leadCell},h('textarea',{'aria-label':'候选回退位',rows:2,value:row.fallbacksText||'',onChange:e=>setExtractForm(current=>({...current,positions:current.positions.map((item,i)=>i===index?{...item,fallbacksText:e.target.value}:item)}))})),
            h('td',{style:leadCell},h('input',{'aria-label':'候选底线',value:row.floor||'',onChange:e=>setExtractForm(current=>({...current,positions:current.positions.map((item,i)=>i===index?{...item,floor:e.target.value}:item)}))})),
            h('td',{style:leadCell},h('code',{style:{fontSize:12}},(row.sourceQuote||'').slice(0,60)),button('删除该条',()=>setExtractForm(current=>({...current,positions:current.positions.filter((_,i)=>i!==index)})),busy)))))),
          h('div',{className:'nonlit-fields',style:{marginTop:10}},h('label',null,'命名（人工确认才落库）',h('input',{'aria-label':'提取 playbook 命名',value:extractForm.name||'',onChange:e=>setExtractForm({...extractForm,name:e.target.value})})),
            h('label',null,'类型',h('input',{'aria-label':'提取 playbook 类型',value:extractForm.contractType||'',onChange:e=>setExtractForm({...extractForm,contractType:e.target.value})})),
            h('label',null,'法域',h('input',{'aria-label':'提取 playbook 法域',value:extractForm.jurisdiction||'',onChange:e=>setExtractForm({...extractForm,jurisdiction:e.target.value})})),
            h('label',null,'侧别',h('input',{'aria-label':'提取 playbook 侧别',value:extractForm.side||'',onChange:e=>setExtractForm({...extractForm,side:e.target.value})}))),
          h('div',{className:'nonlit-actions',style:{marginTop:8}},button('命名保存（仅一条新库版本）',saveExtract,busy,{'data-extract-save':true,style:primaryControl}),button('取消（无任何落库）',cancelPreview,busy,{'data-extract-cancel':true}))):null)
      :tab==='fit'?h('div',{style:{marginTop:12}},
        h('div',{className:'nonlit-fields'},h('label',null,'playbook',h('select',{'aria-label':'fit playbook',value:fitPick,onChange:e=>setFitPick(e.target.value)},h('option',{value:''},'选择立场规则'),items.map(row=>h('option',{key:row.id,value:row.id},row.name+'（'+row.jurisdiction+' · '+row.side+'）')))),
          h('label',null,'documentId',h('input',{'aria-label':'fit documentId',value:fitDoc.documentId,onChange:e=>setFitDoc({...fitDoc,documentId:e.target.value})})),
          h('label',null,'revision',h('input',{'aria-label':'fit revision',type:'number',min:1,value:fitDoc.revision,onChange:e=>setFitDoc({...fitDoc,revision:e.target.value})}))),
        h('div',{className:'nonlit-actions',style:{marginTop:8}},button('跑 fit 判定（四态+逐字引用）',runFit,busy,{'data-fit-run':true,style:primaryControl,disabled:!fitPick})),
        fitResult?h('div',{'data-fit-report':true,style:{marginTop:12}},
          h('p',{'data-fit-jurisdiction-hint':true,className:'nonlit-muted'},`法域/侧别提示：${fitResult.playbook?.jurisdiction||''} · ${fitResult.playbook?.side||''}；与合同实际法域/侧别不符时（例如中国法样本套 ${fitResult.playbook?.jurisdiction||''} 表）本表只作立场参考，不自动插入 Delaware/EW 或 GBP 数值，也不自动接受底线。`),
          Object.entries(groupByVerdict(fitResult.results)).map(([verdict,rows])=>rows.length?h('div',{key:verdict,'data-fit-group':verdict},
            h('h3',null,(FIT_GROUPS[verdict]||[verdict,{}])[0]+'（'+rows.length+'）'),
            h('ul',{style:{paddingLeft:18}},rows.map(row=>h('li',{key:row.clauseKey,'data-fit-row':row.clauseKey},
              h('span',{'data-fit-verdict':row.verdict,style:{border:'1px solid '+color.border,borderRadius:4,padding:'0 6px',fontSize:12,...(FIT_GROUPS[verdict]||[verdict,{}])[1]}},row.clauseKey),
              row.quote?h('span',{style:{marginLeft:8}},'「'+row.quote.slice(0,60)+(row.quote.length>60?'…':'')+'」'):null,
              row.unanchored?h('span',{'data-fit-unanchored':true,style:{marginLeft:8,color:color.muted,border:'1px solid '+color.border,borderRadius:4,padding:'0 6px',fontSize:12}},'引用未定位（灰标）'):null,
              row.start!==undefined?button('在原文定位',()=>setNotice('在原文定位待接（docs 侧原件 quote 定位未接）；引用已锚定于字符 '+row.start+'–'+row.end),busy,{style:{marginLeft:8,padding:'2px 8px'}}):null,
              row.note?h('span',{className:'nonlit-muted',style:{marginLeft:8}},row.note):null)))):null))
        :null)
      :h('div',{style:{marginTop:12}},
        h('div',{className:'nonlit-fields'},h('label',null,'playbook',h('select',{'aria-label':'复盘 playbook',value:debriefPick,onChange:e=>setDebriefPick(e.target.value)},h('option',{value:''},'选择立场规则'),items.map(row=>h('option',{key:row.id,value:row.id},row.name)))),
          h('label',null,'窗口起',h('input',{'aria-label':'复盘窗口起',type:'date',value:debriefWindow.windowFrom,onChange:e=>setDebriefWindow({...debriefWindow,windowFrom:e.target.value})})),
          h('label',null,'窗口止',h('input',{'aria-label':'复盘窗口止',type:'date',value:debriefWindow.windowTo,onChange:e=>setDebriefWindow({...debriefWindow,windowTo:e.target.value})}))),
        h('div',{className:'nonlit-actions',style:{marginTop:8}},button('跑签后复盘（人工启动批处理）',runDebrief,busy,{'data-debrief-run':true,style:primaryControl,disabled:!debriefPick}),button('检查提案',scanProposals,busy,{'data-proposals-scan':true,disabled:!debriefPick})),
        debriefResult?h('div',{'data-debrief-result':true,style:{marginTop:10}},
          h('p',{className:'nonlit-muted'},`run ${debriefResult.run.id.slice(0,18)}… · 分母 ${debriefResult.run.denominator.denominator} 份 · 已签 ${debriefResult.run.denominator.signed.length} · 待核 ${debriefResult.run.denominator.pendingExecution.map(row=>row.name).join('、')||'无'}（文件名 executed 仅提示待核，不算已签）`),
          deviations.length?h('table',{'aria-label':'偏差表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['条款','方向','签署日','quote','basis','one-off'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,deviations.map(row=>h('tr',{key:row.id,'data-deviation-row':row.id},
            h('td',{style:leadCell},row.clause_key),h('td',{style:leadCell},row.direction==='against_us'?'不利于我方':'有利于我方'),h('td',{style:leadCell},row.signed_on),h('td',{style:leadCell},'（原文锚定 #'+String(row.id).slice(-6)+'）'),
            h('td',{style:leadCell},h('input',{'aria-label':'偏差 basis',defaultValue:row.basis,onBlur:e=>{if(e.target.value.trim()!==row.basis)annotate(row.id,{basis:e.target.value})}})),
            h('td',{style:leadCell},h('input',{type:'checkbox','aria-label':'偏差 one-off',checked:!!row.one_off,onChange:e=>annotate(row.id,{oneOff:e.target.checked})})))))):h('p',{className:'nonlit-muted'},'该窗口内已签合同无偏差（或候选不可读）。'),
          proposals.length?h('div',{'data-proposals-list':true,style:{marginTop:12}},h('h3',null,'待审提案'),
            proposals.map(row=>h('div',{key:row.id,'data-proposal-row':row.id,style:{border:`1px solid ${color.border}`,borderRadius:8,padding:10,marginBottom:8}},
              h('strong',null,(row.proposal.recommendation==='revise'?'修订（revise）':row.proposal.recommendation==='clarify'?'澄清（clarify）':'提请讨论（flag）')+' · '+row.clause_key),
              h('p',{className:'nonlit-muted'},row.proposal.rationale),
              h('details',null,h('summary',null,'追到样本（'+row.supporting.length+'）'),h('ul',{style:{paddingLeft:18}},row.supporting.map(id=>h('li',{key:id},id)))),
              row.status==='pending'?h('div',null,
                h('label',null,'接受前编辑文本（editedChange.text，必填）',h('textarea',{'aria-label':'提案编辑文本',rows:2,value:editedChange[row.id]?.text||'',onChange:e=>setEditedChange({...editedChange,[row.id]:{...(editedChange[row.id]||{}),clauseKey:row.clause_key,text:e.target.value}})})),
                h('div',{className:'nonlit-actions'},button('Accept（同 CAS 写新版本）',()=>decide(row.id,'accept'),busy,{'data-proposal-accept':row.id,style:primaryControl}),button('Reject',()=>decide(row.id,'reject'),busy,{'data-proposal-reject':row.id}),button('Defer',()=>decide(row.id,'defer'),busy)))
              :h('p',{className:'nonlit-muted'},({accepted:'已接受（rev '+row.source_revision+' 起）',rejected:'已拒绝：策略未改；仅拒绝日之后的新样本再达标才重提',deferred:'已搁置：策略未改'})[row.status]))))
          :h('p',{className:'nonlit-muted',style:{marginTop:8}},'当前无提案（同条款 5 条同向偏差/滚动 12 个月才自动出提案；拒绝后仅新样本再达标才重提）。')):null))
  }
  // P04-W03（A0021）：合同请求分诊子区——交易事实 key/value/source 三元组（来源
  // policy/request/contract），提交 /contracts/save；详情显示冲突双值与保守路由结论、
  // 三档分层（full/targeted/selfserve）；tier=full 的请求带默认字段跳转创建审查表单。
  function ContractIntakePanel({projectId,onLaunchReview}) {
    const [items,setItems]=useState([]),[form,setForm]=useState(null),[selected,setSelected]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const freshForm=()=>({title:'',facts:[{key:'',value:'',source:'request'}],tier:'full',tierReason:''})
    const list=async()=>setItems((await api('/contracts/list?project_id='+encodeURIComponent(projectId))).intakes)
    useEffect(()=>{run(list)},[projectId])
    const setFact=(index,key,keyValue)=>setForm(current=>({...current,facts:current.facts.map((row,rowIndex)=>rowIndex===index?{...row,[key]:keyValue}:row)}))
    const save=()=>run(async()=>{
      const saved=await api('/contracts/save',{project_id:projectId,title:form.title,dealFacts:form.facts.filter(row=>row.key.trim()),tier:form.tier,tierReason:form.tierReason})
      setSelected(saved);setForm(null);await list();setNotice('分诊记录已保存'+(saved.conflicts.length?'；'+saved.conflicts.length+' 项冲突按保守原则路由':''))
    })
    const sourceLabels={policy:'政策',request:'请求',contract:'合同'},tierLabels={full:'全面审查（full）',targeted:'定向审查（targeted）',selfserve:'自助处理（selfserve）'}
    return h('section',{'data-contract-intake':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'合同请求分诊'),button('登记合同请求',()=>{setForm(freshForm());setSelected(null)},busy)),
      h('p',{className:'nonlit-muted'},'交易事实逐项登记来源（政策/请求/合同）；同键多源冲突保留双值并按保守值路由；无政策，不套默认金额阈值。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();save()}},
        h('div',{className:'nonlit-fields'},h('label',null,'请求标题',h('input',{'aria-label':'合同请求标题',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})})),
          h('label',null,'分诊档位',h('select',{'aria-label':'分诊档位',value:form.tier,onChange:e=>setForm({...form,tier:e.target.value})},Object.entries(tierLabels).map(([value,label])=>h('option',{key:value,value},label)))),
          h('label',null,'分诊理由',h('input',{'aria-label':'分诊理由',value:form.tierReason,onChange:e=>setForm({...form,tierReason:e.target.value})}))),
        form.facts.map((row,index)=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
          h('input',{'aria-label':'第'+(index+1)+'项事实键',placeholder:'事实键（如 amount）',style:{...control,maxWidth:180},value:row.key,onChange:e=>setFact(index,'key',e.target.value)}),
          h('input',{'aria-label':'第'+(index+1)+'项事实值',placeholder:'值（未知留空）',style:{...control,flex:'1 1 200px'},value:row.value,onChange:e=>setFact(index,'value',e.target.value)}),
          h('select',{'aria-label':'第'+(index+1)+'项来源',value:row.source,onChange:e=>setFact(index,'source',e.target.value)},Object.entries(sourceLabels).map(([value,label])=>h('option',{key:value,value},label))),
          button('移除第'+(index+1)+'项',()=>setForm(current=>({...current,facts:current.facts.filter((_,rowIndex)=>rowIndex!==index)}),busy,{style:{...control,padding:'4px 8px'}})))),
        h('div',{className:'nonlit-actions'},button('添加一项交易事实',()=>setForm(current=>({...current,facts:[...current.facts,{key:'',value:'',source:'request'}]}),busy)),
          h('button',{type:'submit',style:primaryControl,disabled:busy},'保存分诊记录'),button('取消分诊草稿',()=>setForm(null),busy)))
      :selected?h('div',null,
        h('div',{className:'nonlit-actions'},button('返回分诊列表',()=>setSelected(null),busy),h('strong',null,selected.title)),
        h('p',{className:'nonlit-muted'},'档位：'+(tierLabels[selected.tiers?.tier]||selected.tiers?.tier||'未分诊')+(selected.tiers?.reason?' · '+selected.tiers.reason:'')+(selected.route?.route?' · 审查路由：'+selected.route.route:'')),
        selected.conflicts.length?h('div',{'data-intake-conflicts':true},h('h3',null,'冲突双值（保守路由）'),selected.conflicts.map((row,index)=>h('p',{key:index},row.key+'：'+row.values.map(v=>v.value+'（'+(sourceLabels[v.source]||v.source)+'）').join(' vs ')+' → '+(row.resolution==='conservative'?'按保守值路由'+(row.conservativeValue!==undefined&&row.conservativeValue!==null?'（'+row.conservativeValue+'）':''):'待人工决定')))):h('p',{className:'nonlit-muted'},'无多源冲突。'),
        selected.tiers?.tier==='full'&&button('按分诊结果建审查',()=>{onLaunchReview?.({title:selected.title});setNotice('已带默认字段打开创建审查表单')},busy,{'data-intake-launch':true}),
        h('details',null,h('summary',null,'查看交易事实'),h('pre',{style:{whiteSpace:'pre-wrap',font:'inherit',maxHeight:240,overflow:'auto'}},selected.dealFacts.map(row=>row.key+' = '+row.value+'（'+(sourceLabels[row.source]||row.source)+'）').join('\n'))))
      :items.length?h('ul',{'aria-label':'合同请求分诊记录',style:{listStyle:'none',padding:0}},items.map(row=>h('li',{key:row.id,style:{borderBottom:'1px solid var(--ds-border)',padding:'10px 0'}},button(row.title,()=>run(async()=>setSelected(await api('/contracts/item?id='+encodeURIComponent(row.id)))),busy),h('span',{className:'nonlit-muted',style:{marginLeft:12}},(tierLabels[row.tiers?.tier]||'未分诊')+(row.conflicts.length?' · '+row.conflicts.length+' 项冲突':''))))):h('p',{className:'nonlit-muted'},'还没有合同请求分诊记录。'))
  }
  function ContractReviewApplication({projectId,initialDraft,onDraftConsumed,openedReview,onReviewConsumed,onNavigateApplication}) {
    const [jobs,setJobs]=useState([]),[value,setValue]=useState(null),[form,setForm]=useState(null),[picked,setPicked]=useState([]),[author,setAuthor]=useState('')
    const [profiles,setProfiles]=useState([])
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const states={draft:'尚未开始',running:'审查中',partial:'部分完成',completed:'已完成',cancelled:'已取消',needs_decision:'待决定（dealbreaker 命中）'},phases={precheck:'dealbreaker 预查',segment:'分段初审',independent:'独立复核',cross:'跨段联动'}
    // P04-W02（A0004–A0016）：代表方专项 profile 族——专项方法下拉、必填我方代表、
    // severity critical 红档徽标、生成 issues 清单按钮；法域专用两项带勿选后缀。
    const profileHints={'nda-review':'例如：披露方 / 接收方','bpo-agreement-review':'例如：客户 / 供应商','commercial-lease-review':'例如：出租人 / 承租人','credit-agreement-review':'例如：借款人 / 贷款人','employment-agreement-review':'例如：雇主 / 雇员','guarantee-agreement-review':'例如：保证人 / 权利人','shareholder-agreement-review':'例如：多数股东 / 少数股东','issues-list-draft':'例如：我方代表的合同方','contract-risk-review':'例如：卖方 / 买方','contract-clause-checklist':'例如：我方代表的合同方'}
    const profileSuffix=key=>key==='contract-risk-review'||key==='contract-clause-checklist'?'（专用/覆盖清单，中国法合同勿选）':key==='msa-review'||key==='dpa-review'||key==='design-partner-review'?'（含只读对照模板；报告只指来件）':''
    const severityRank={critical:4,high:3,medium:2,low:1,unknown:0}
    const severityBadge=severity=>({critical:['致命',{border:`1px solid ${color.danger}`,color:color.danger}],high:['高',{}],medium:['中',{}],low:['低',{}],unknown:['待核',{}]})[severity]||['待核',{}]
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const list=async()=>setJobs((await api('/nonlit/reviews?project_id='+encodeURIComponent(projectId))).reviews)
    // P04-W52（C004）：修订署名默认值=创建时冻结的审查人名快照（展示标签；可改）。
    const [decisions,setDecisions]=useState({}),[exportError,setExportError]=useState('')
    const show=result=>{setValue(result);setPicked(result.review.selected_ids);setAuthor(result.review.reviewerName||'');setDecisions({})}
    const open=async id=>{setValue(null);setForm(null);show(await api('/nonlit/reviews/item?id='+encodeURIComponent(id)))}
    useEffect(() => {
      if (openedReview?.review?.project_id !== projectId) return
      setForm(null)
      show(openedReview)
      onReviewConsumed?.()
    }, [openedReview, projectId])
    useEffect(()=>{run(list)},[projectId])
    useEffect(()=>{api('/nonlit/profiles').then(value=>setProfiles(value.profiles)).catch(e=>setError(e.message))},[])
    // P04-W03（A0066）：入口判边区客户规则下拉的名单——读现 GET /clients?limit=500（现有行为）。
    const [clients,setClients]=useState([])
    useEffect(()=>{api('/clients?limit=500').then(value=>setClients(value.clients||[])).catch(()=>{})},[])
    // P04-W04（A0104）：审查创建表单「立场规则」下拉的名单——读现 GET /playbooks/list（库列表）。
    const [playbooks,setPlaybooks]=useState([])
    useEffect(()=>{api('/playbooks/list').then(value=>setPlaybooks(value.playbooks||[])).catch(()=>{})},[])
    useEffect(()=>{if(value?.review.status!=='running')return;let active=true;const timer=setInterval(()=>api('/nonlit/reviews/item?id='+encodeURIComponent(value.review.id)).then(result=>{if(active){setValue(result);if(result.review.status!=='running')list()}}).catch(e=>{if(active)setError(e.message)}),5000);return()=>{active=false;clearInterval(timer)}},[value?.review.id,value?.review.status])
    // P04-W01（A0002/A0142/A0143）：新建表单增加审查尺度/代表方/目标与参照文件三组控件；
    // draftSessionId 由前端生成，同会话并发创建由服务端进程内去重；创建成功把 review.id
    // 存入 sessionStorage 'jc.lastReviewId'（docs 侧旧版本提示条按它回查冻结 revision）。
    const freshForm=()=>({title:'',stance:'',text:'',contractStrategy:{reviewScale:'balanced',ourPartyLabel:''},profile:{key:'',representedParty:''},targets:[],primaryIndex:0,draftSessionId:'draft-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),
      // P04-W03（A0027/A0035/A0066）：统一入口判边区——route/companySide/dataRole 与客户
      // standing rules（clientId 取现 /clients 列表 + 规则文本 + 只读 revision），提交随
      // routing 字段冻结进 routing_json。
      routing:{route:'',reason:'',companySide:'',dataRole:'unknown',clientRules:{clientId:'',revision:'',text:''},
      // P04-W04（A0152）：「立场规则」下拉——可空；提交随创建请求冻结 playbookId，
      // 服务端校验存在后把 {playbookId, playbookRevision} 冻进 routing_json。
      playbookId:''}})
    const setTarget=(index,key,keyValue)=>setForm(current=>({...current,targets:current.targets.map((row,rowIndex)=>rowIndex===index?{...row,[key]:keyValue}:row)}))
    // P04-W03（A0021）：合同请求分诊跳转——tier=full 的请求带默认字段打开创建审查表单（用后即清）。
    useEffect(()=>{if(initialDraft){setValue(null);setError('');setNotice('');setForm({...freshForm(),title:initialDraft.title||''});onDraftConsumed?.()}},[initialDraft])
    const create=()=>run(async()=>{
      if(form.profile.key&&!form.profile.representedParty.trim())throw Error('选择专项方法时须填写我方代表（未明确代表方先完成一次必要追问）')
      const targets=form.targets.map(row=>({role:row.role,documentId:row.documentId.trim(),revision:Number(row.revision)})).filter(row=>row.documentId)
      const routing=form.routing,hasRules=routing.clientRules.text.trim()
      if(hasRules&&!routing.clientRules.clientId)throw Error('填写客户规则时须先选择客户（clientId）')
      const routingPayload=(routing.route||routing.companySide.trim()||routing.dataRole!=='unknown'||routing.reason.trim()||hasRules)?{
        ...(routing.route?{route:routing.route}:{}),
        ...(routing.reason.trim()?{reason:routing.reason.trim()}:{}),
        ...(routing.companySide.trim()?{companySide:routing.companySide.trim()}:{}),
        dataRole:routing.dataRole||'unknown',
        ...(hasRules?{clientRules:{clientId:routing.clientRules.clientId,revision:Number(routing.clientRules.revision)||1,text:routing.clientRules.text}}:{})}:undefined
      if(form.text.length>500000)throw Error('合同正文 '+form.text.length+' 字符，超过 500000 字符上限')
      const result=await api('/nonlit/reviews/create',{reviewType:form.reviewType,project_id:projectId,title:form.title,stance:form.stance,text:form.text,
        contractStrategy:{reviewScale:form.contractStrategy.reviewScale,...(form.contractStrategy.ourPartyLabel.trim()?{ourPartyLabel:form.contractStrategy.ourPartyLabel.trim()}:{})},
        draftSessionId:form.draftSessionId,...(form.profile.key?{profile:{key:form.profile.key,representedParty:form.profile.representedParty.trim()}}:{}),...(targets.length?{targets,primaryIndex:form.primaryIndex}:{}),...(routingPayload?{routing:routingPayload}:{}),
        ...(form.routing.playbookId?{playbookId:form.routing.playbookId}:{})})
      sessionStorage.setItem('jc.lastReviewId',result.review.id)
      show(result);setForm(null);await list();setNotice('审查任务已保存，原文保持独立副本；点击“开始审查”运行。')
    })
    const partyField=form&&form.profile.key?h('label',null,'我方代表',h('input',{'aria-label':'我方代表',required:true,placeholder:profileHints[form.profile.key]||'我方代表的合同身份',value:form.profile.representedParty,onChange:e=>setForm({...form,profile:{...form.profile,representedParty:e.target.value}})})):null
    const start=()=>run(async()=>{show(await api('/nonlit/reviews/start',{id:value.review.id,expectedRevision:value.review.revision}));await list();setNotice('审查已开始，可随时取消；已取得意见会保留。')})
    // P04-W03（A0030）：dealbreaker 命中后的人工放行——确认已知晓命中，置回 partial 后用
    // 「重试未完成审查」继续原三阶段；命中预查结果保留。
    const continueReview=()=>run(async()=>{show(await api('/nonlit/reviews/continue',{id:value.review.id,expectedRevision:value.review.revision,confirmed:true}));await list();setNotice('已确认知晓 dealbreaker 命中；点击“重试未完成审查”继续常规审查。')})
    const cancel=()=>run(async()=>{const result=await api('/nonlit/reviews/cancel',{id:value.review.id});show(result);await list();setNotice(result.partial?.interrupt||'审查已取消，已取得意见保留，可重试剩余环节。')})
    const select=async()=>{const result=await api('/nonlit/reviews/select',{id:value.review.id,expectedRevision:value.review.revision,ids:picked,decisions});show(result);return result}
    const exportTable=(format,copy=false)=>run(async()=>{
      setExportError('')
      try {
        const selected=await select()
        const result=await api('/nonlit/reviews/export',{id:selected.review.id,expectedRevision:selected.review.revision,format})
        show(result)
        if (copy) {
          try {
            const bytes=Uint8Array.from(atob(result.export.base64),c=>c.charCodeAt(0))
            await navigator.clipboard.writeText(new TextDecoder().decode(bytes))
            setNotice('已复制 '+result.export.applied_ids.length+' 条意见。')
            return
          } catch (error) {
            downloadContractFile(result.export)
            setNotice('剪贴板不可用，已下载同一份 TSV。')
            return
          }
        }
        downloadContractFile(result.export)
        setNotice('已导出 '+result.export.applied_ids.length+' 条意见。')
      } catch(error) {
        setExportError(error.message)
        throw error
      }
    })
    const download=()=>run(async()=>{const selected=await select(),result=await api('/nonlit/reviews/export',{id:selected.review.id,expectedRevision:selected.review.revision,author});show(result);const bytes=Uint8Array.from(atob(result.export.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})),link=document.createElement('a');link.href=url;link.download=result.export.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice(`所选${result.export.applied_ids.length}条修订已导出：${result.export.path}。原文未改。署名显示：${result.displayAuthor||author||'（空）'}（DOCX 修订 author 语义不变）。`)})
    // P04-W02（A0011）：生成 issues 清单——先把所选意见按现有 select 接口保存，再调
    // /nonlit/reviews/issues-docx 拿 base64，按现有 download 逻辑（Blob+a.download）另存；
    // 仅当已取得意见非空时可用。
    const exportIssues=()=>run(async()=>{const selected=await select(),result=await api('/nonlit/reviews/issues-docx',{id:selected.review.id,expectedRevision:selected.review.revision,author});show(result);const bytes=Uint8Array.from(atob(result.issues_docx.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})),link=document.createElement('a');link.href=url;link.download='issues 清单-'+selected.review.title+'.docx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('issues 清单已生成：'+result.issues_docx.path)})
    // P04-W52（A0147）：对手方变更分诊——表单粘贴/逐行录入变更与规则快照 → 一次真实
    // Pi turn 建议（服务端留档）；verdict 徽标（建议接受=绿/待审=黄/建议拒绝=红）+
    // 理由 + inferred 灰标；冲突与缺项按 partial 分母显示；triage_incomplete 显示留档
    // 提示；human 处置按钮只作本地记录（批量正式接受/拒绝走 docs 原生修订流程）。
    const [triage,setTriage]=useState(null)
    const triageBadge={accept:['建议接受',{border:'1px solid #1a7f37',color:'#1a7f37'}],review:['待审',{border:'1px solid #b8860b',color:'#8a6d3b'}],reject:['建议拒绝',{}]}
    const parseTriageLines=text=>String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{
      const parts=line.split('|').map(part=>part.trim())
      if(!parts[0])throw Error('每行须以 changeId 开头（| 分隔：changeId|documentId|baseRevision|author|type|before|after|scope）')
      const [changeId,documentId,baseRevision,lineAuthor,type,before,after,scope]=parts
      return {changeId,documentId:documentId||'',baseRevision:baseRevision||'',author:lineAuthor||'',type:type||'',before:before||'',after:after||'',scope:scope||''}
    })
    const runTriage=()=>run(async()=>{
      const changes=parseTriageLines(triage.changes)
      if(!changes.length)throw Error('请逐行录入对手方变更（每行以 changeId 开头，| 分隔八列）')
      const result=await api('/nonlit/reviews/changes/triage',{changes,rulesSnapshot:triage.rules,reviewId:value.review.id})
      setTriage({...triage,result})
    })
    const triageLocal=(changeId,verdict)=>setTriage(current=>({...current,result:{...current.result,triage:{...current.result.triage,verdicts:current.result.triage.verdicts.map(item=>item.changeId===changeId?{...item,local:verdict}:item)}}}))
    // P04-W52：docs 侧 verdict 徽标点击跳回本审查页（docs 侧 dispatch，本侧 open 快照详情）。
    useEffect(()=>{const jump=event=>{const id=event.detail&&event.detail.reviewId;if(id)run(()=>open(id))};window.addEventListener('juscite:open-contract-review',jump);return()=>window.removeEventListener('juscite:open-contract-review',jump)},[])
    const triagePanel=!triage?null:h('div',{'data-change-triage':true,style:{border:`1px solid ${color.border}`,borderRadius:8,padding:14,marginTop:12}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('strong',null,'对手方变更分诊（AI 建议·人控批处置）'),button('收起分诊表单',()=>setTriage(null),busy)),
      h('p',{className:'nonlit-muted'},'逐行录入或粘贴对手方变更（| 分隔：changeId|documentId|baseRevision|author|type|before|after|scope），附规则快照全文；缺规则或缺上下文由模型一律标待审，不自动放行。结果只作建议留档，正式接受/拒绝走 docs 原生修订流程。'),
      h('label',null,'对手方变更清单',h('textarea',{'aria-label':'对手方变更清单',rows:5,placeholder:'C-001|doc-9|r2|对方律所|deletion|原文表述||付款条款',value:triage.changes,style:{...control,width:'100%',boxSizing:'border-box'},onChange:e=>setTriage({...triage,changes:e.target.value})})),
      h('label',null,'规则快照文本（playbook / preferred positions 全文）',h('textarea',{'aria-label':'规则快照文本',rows:4,placeholder:'我方常用立场、底线条款等完整规则快照；可空（缺规则项将标待审）',value:triage.rules,style:{...control,width:'100%',boxSizing:'border-box'},onChange:e=>setTriage({...triage,rules:e.target.value})})),
      h('div',{className:'nonlit-actions',style:{marginTop:8}},button('开始分诊（发送一次模型回合）',runTriage,busy,{'data-triage-run':true,style:primaryControl})),
      triage.result&&triage.result.ok===false&&triage.result.code==='triage_incomplete'?h('p',{'data-triage-incomplete':true,role:'alert',style:{marginTop:10,color:color.danger}},'原始模型输出已留档，未完成分诊。'+(triage.result.detail?'（'+triage.result.detail+'）':'')):null,
      triage.result&&triage.result.ok?h('div',{style:{marginTop:10}},
        triage.result.salvaged?h('p',{role:'status',style:{color:'#8a6d3b'}},'回合收尾中断，已抢救完整结果并落库（salvage）。'):null,
        h('p',{className:'nonlit-muted','data-triage-total':true},`共 ${triage.result.triage.verdicts.length} 条结论${triage.result.triage.conflicts.length?` · 重复 changeId 冲突 ${triage.result.triage.conflicts.length} 条（保留先值）`:''}${triage.result.triage.missing.length?` · 缺项补录 ${triage.result.triage.missing.length} 条`:''}（分母=输入变更总数）`),
        triage.result.triage.verdicts.map(item=>(()=>{const [label,badgeStyle]=triageBadge[item.verdict]||['待审',{}];return h('div',{key:item.changeId,'data-triage-verdict-row':item.changeId,style:{borderTop:`1px solid ${color.border}`,padding:'8px 0',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}},
          h('code',null,item.changeId),
          h('span',{'data-triage-verdict':item.verdict,style:{border:`1px solid ${color.border}`,borderRadius:4,padding:'1px 6px',fontSize:12,...badgeStyle}},label),
          item.inferred?h('span',{style:{border:`1px solid ${color.border}`,borderRadius:4,padding:'1px 6px',fontSize:12,color:color.muted}},'缺项补录'):null,
          h('span',{style:{flex:'1 1 240px'}},item.reason),
          ['accept','review','reject'].map(verb=>button('本地记录：'+triageBadge[verb][0],()=>triageLocal(item.changeId,verb),busy,{key:verb,style:{...control,padding:'3px 8px',...(item.local===verb?{fontWeight:700}:{})}})))})())
      ):null)
    return h('section',{'data-contract-review':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'合同审查'),button('新建合同审查',()=>{setForm(freshForm());setValue(null);setError('');setNotice('')},busy)),
      h('p',{className:'nonlit-muted'},'全文分段初审、独立复核及跨段联动后，逐条选择修改。意见中的法律依据仍需专业核验。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();create()}},h('div',{className:'nonlit-fields'},h('label',null,'审查标题',h('input',{'aria-label':'审查标题',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})})),h('label',null,'审查立场',h('input',{'aria-label':'审查立场',placeholder:'例如：服务接受方；关注付款、验收与责任',required:true,value:form.stance,onChange:e=>setForm({...form,stance:e.target.value})})),h('label',null,'审查尺度',h('select',{'aria-label':'审查尺度',value:form.contractStrategy.reviewScale,onChange:e=>setForm({...form,contractStrategy:{...form.contractStrategy,reviewScale:e.target.value}})},[['strict','严格'],['balanced','均衡'],['fast','快速']].map(([scaleValue,scaleLabel])=>h('option',{key:scaleValue,value:scaleValue},scaleLabel)))),h('label',null,'我方代表方',h('input',{'aria-label':'我方代表方',placeholder:'例如：甲方（可空）',value:form.contractStrategy.ourPartyLabel,onChange:e=>setForm({...form,contractStrategy:{...form.contractStrategy,ourPartyLabel:e.target.value}})})),h('label',null,'专项方法',h('select',{'aria-label':'专项方法',value:form.profile.key,onChange:e=>setForm({...form,profile:{key:e.target.value,representedParty:''}})},h('option',{value:''},'通用（不选）'),profiles.map(key=>h('option',{key,value:key},key+profileSuffix(key))))),partyField),
        h('details',{'data-review-targets':true},h('summary',null,'目标与参照文件（可选：引用文书库 documents 的 documentId/revision，恰好一份目标）'),
          form.targets.length===0&&h('p',{className:'nonlit-muted'},'尚未添加目标文件；不添加则按粘贴全文直接审查。'),
          form.targets.map((row,index)=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
            h('select',{'aria-label':'第'+(index+1)+'行角色',value:row.role,onChange:e=>setTarget(index,'role',e.target.value)},[['target','目标主文件'],['reference','参照文件']].map(([roleValue,roleLabel])=>h('option',{key:roleValue,value:roleValue},roleLabel))),
            h('input',{'aria-label':'第'+(index+1)+'行documentId',placeholder:'documentId',style:{...control,flex:'1 1 200px'},value:row.documentId,onChange:e=>setTarget(index,'documentId',e.target.value)}),
            h('input',{'aria-label':'第'+(index+1)+'行revision',type:'number',min:1,step:1,placeholder:'revision',style:{...control,maxWidth:110},value:row.revision,onChange:e=>setTarget(index,'revision',e.target.value)}),
            h('label',{style:{display:'flex',gap:4,alignItems:'center'}},h('input',{type:'radio','aria-label':'第'+(index+1)+'行设为主文件',name:'review-primary',disabled:row.role!=='target',checked:form.primaryIndex===index,onChange:()=>setForm({...form,primaryIndex:index})}),'主文件'),
            button('移除第'+(index+1)+'行',()=>setForm(current=>({...current,targets:current.targets.filter((_,rowIndex)=>rowIndex!==index)}),busy,{style:{...control,padding:'4px 8px'}})))),
          h('div',{className:'nonlit-actions'},button('添加一行目标/参照',()=>setForm(current=>({...current,targets:[...current.targets,{role:'target',documentId:'',revision:''}]}),busy)))),
        // P04-W03（A0027/A0035/A0066）：「入口判边」区——vendor/nda/saas/dpa/msa/design-partner
        // 路由、代表方侧别、数据角色与可折叠客户 standing rules 区；提交随 routing 冻结。
        h('details',{'data-review-routing':true},h('summary',null,'入口判边（可选：审查路由 / 我方侧别 / 数据角色 / 客户 standing rules）'),
          h('div',{className:'nonlit-fields',style:{marginTop:10}},
            h('label',null,'审查入口路由',h('select',{'aria-label':'审查入口路由',value:form.routing.route,onChange:e=>setForm({...form,routing:{...form.routing,route:e.target.value}})},[['','自动（generic）'],['vendor','供应商协议（先跑 dealbreaker 预查）'],['nda','保密协议（三色分诊）'],['saas','SaaS 协议（六专项覆盖）'],['dpa','数据处理协议（按角色双向审查）'],['msa','主服务协议'],['design-partner','设计伙伴协议']].map(([routeValue,routeLabel])=>h('option',{key:routeValue,value:routeValue},routeLabel)))),
            h('label',null,'我方侧别',h('select',{'aria-label':'我方侧别',value:form.routing.companySide,onChange:e=>setForm({...form,routing:{...form.routing,companySide:e.target.value}})},[['','不明'],['采购方','采购方'],['供应方','供应方'],['销售方','销售方']].map(([sideValue,sideLabel])=>h('option',{key:sideValue,value:sideValue},sideLabel)))),
            h('label',null,'数据角色（DPA）',h('select',{'aria-label':'数据角色',value:form.routing.dataRole,onChange:e=>setForm({...form,routing:{...form.routing,dataRole:e.target.value}})},[['unknown','不明（不猜，先澄清）'],['controller','控制者 controller'],['processor','处理者 processor']].map(([roleValue,roleLabel])=>h('option',{key:roleValue,value:roleValue},roleLabel)))),
            h('label',null,'判边理由',h('input',{'aria-label':'判边理由',placeholder:'例如：标题为供应商协议且为我方采购',value:form.routing.reason,onChange:e=>setForm({...form,routing:{...form.routing,reason:e.target.value}})})),
            h('label',null,'立场规则',h('select',{'aria-label':'立场规则',value:form.routing.playbookId||'',onChange:e=>setForm({...form,routing:{...form.routing,playbookId:e.target.value}})},h('option',{value:''},'不附立场规则（可空）'),playbooks.map(row=>h('option',{key:row.id,value:row.id},`${row.name}（${row.contract_type} · ${row.jurisdiction} · ${row.side}${row.builtin?' · 内置':''}）`))),
              h('p',{className:'nonlit-muted'},'选用后本审查同步输出 playbook fit 判定（四态+逐字引用）；审查中冻结所选版本。'),
              button('把立场规则带入工作台', () => {
                const playbookId = form.routing.playbookId
                if (!onNavigateApplication?.('workspace-home', undefined, {
                  id: crypto.randomUUID(), kind: 'runPlaybook', payload: { playbookId, projectId }
                })) setError('工作台入口不可用')
              }, !form.routing.playbookId || busy)),
            h('details',null,h('summary',null,'客户 standing rules（可选：随首轮快照并入，冲突不静默）'),
              h('label',null,'客户',h('select',{'aria-label':'客户规则客户',value:form.routing.clientRules.clientId,onChange:e=>{const client=clients.find(row=>row.id===e.target.value);setForm({...form,routing:{...form.routing,clientRules:{...form.routing.clientRules,clientId:e.target.value}}})}},h('option',{value:''},'不并入客户规则'),clients.map(row=>h('option',{key:row.id,value:row.id},row.name)))),
              h('label',null,'规则文本',h('textarea',{'aria-label':'客户规则文本',rows:4,placeholder:'客户已审定的 standing rules 全文',value:form.routing.clientRules.text,onChange:e=>setForm({...form,routing:{...form.routing,clientRules:{...form.routing.clientRules,text:e.target.value}}})})),
              h('p',{className:'nonlit-muted'},'规则版本 rev '+(form.routing.clientRules.revision||'1')+'（只读，随审查冻结；冲突项出具名待决定，不由模型静默取舍）')))),
        h('label',null,'读取UTF-8合同文本',h('input',{'aria-label':'读取UTF-8合同文本',type:'file',accept:'.txt,.md',onChange:e=>{const file=e.target.files?.[0];if(file)run(async()=>{const text=await file.text();if(text.length>500000)throw Error('合同 '+text.length+' 字符，超过500000字符，请按独立合同处理，不能截断');setForm(current=>({...current,text}))})}})),
        button('用 Pi 识别类型（首 6000 字）',()=>run(async()=>{
          const result=await api('/nonlit/reviews/classify',{text:form.text})
          setForm(current=>current&&current.text===form.text&&current.reviewType===form.reviewType?{...current,reviewType:result.reviewType}:current)
        }),busy||!form.text),
        h('label',null,'合同类型（可覆盖）',h('input',{value:form.reviewType??form.text.match(/(?:买卖|租赁|劳动|服务|借款|保密)(?:合同|协议)/)?.[0]??'',onChange:e=>setForm({...form,reviewType:e.target.value})})),
        h('label',null,'合同全文',h('textarea',{'aria-label':'合同全文',required:true,rows:14,value:form.text,onChange:e=>setForm({...form,text:e.target.value})})),h('p',{className:'nonlit-muted'},`${form.text.length}字符。导出为文本合同的Word修订副本；保留换行，不继承来源Word的版式。原始文件只读。`),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存审查任务'),button('取消审查草稿',()=>{setForm(null);setNotice('草稿已取消，未创建审查任务')},busy))):
      value?h('div',null,value.steps?.filter(s=>s.stream&&s.turn_id&&s.status!=='queued'&&s.status!=='completed').map(s=>h(ProvisionalStream,{key:value.review.id+s.turn_id,stream:s.stream})),value.review.status==='completed'&&h('p',null,'原文定位已核验 · 法律适用待核'),h('div',{className:'nonlit-actions'},button('返回审查列表',()=>{setValue(null);setError('');list()},busy),h('strong',null,value.review.title),h('span',{'aria-label':'合同审查状态'},states[value.review.status]),value.review.status==='running'?button('取消正在进行的审查',cancel,busy):value.review.status==='needs_decision'?button('继续常规审查（已知晓命中）',continueReview,busy,{'data-review-continue':true,style:primaryControl}):value.review.status!=='completed'&&button(value.review.status==='draft'&&!/usage_budget_exhausted|admission_full/.test(error)?'开始审查':'重试未完成审查',start,busy,{style:primaryControl}),
        // P04-W03（A0030）：vendor 路由的任务在开始按钮旁提示先跑 dealbreaker 预查。
        value.routing?.route==='vendor'&&value.review.status!=='needs_decision'&&value.review.status!=='completed'?h('span',{'data-review-precheck-hint':true,className:'nonlit-muted'},'先跑 dealbreaker 预查'):null),
        value.queue&&h('p',{'aria-label':'审查队列'},'第 '+Math.min(value.steps.length,value.steps.filter(s=>s.status==='completed').length+1)+'/'+value.steps.length+' 项 · 在途 '+value.queue.running+' · 排队 '+value.queue.queued,
          value.usage&&(' · 模型预算 '+value.usage.usedCalls+'/'+value.usage.plan.modelCalls+' 次 · 已用及预留 '+value.usage.usedOutputTokens+'/'+value.usage.plan.outputTokens+' 输出 token')),
        value.review.error&&h('p',{style:{color:color.danger}},value.review.error),
        Array.isArray(value.stale)&&value.stale.length?h('div',{'data-review-stale':true,role:'note',style:{border:`1px solid ${color.border}`,borderLeft:`3px solid ${color.danger}`,padding:'8px 12px',marginBottom:10}},value.stale.map((entry,index)=>h('p',{key:index,style:{margin:'2px 0'}},
          entry.documentId?(entry.unknown?'来源版本暂读不到，未核（'+(entry.label||entry.documentId)+'），不当作仍新鲜。':'第 '+(index+1)+' 份文件已从 revision '+entry.from+' 变为 '+entry.to+'，意见基于旧版本。')
          :entry.strategy==='reviewScale'?'审查尺度设置已从原始值「'+entry.from+'」归一为 balanced。':entry.strategy==='stance'?'审查立场在创建后已变更（'+entry.from+' → '+entry.to+'），意见基于旧立场。':''))):null,
        h('p',{className:'nonlit-muted'},`${value.review.original_text.length}字符 · ${value.steps.filter(step=>step.status==='completed').length}/${value.steps.length}个审查环节完成 · ${value.issues.length}条已取得意见`),
        // P04-W52（A0147）：意见清单区「对手方变更分诊」入口（AI 建议与留档，不自动处置）。
        h('div',{className:'nonlit-actions','data-triage-entry':true},button('对手方变更分诊',()=>setTriage({changes:'',rules:'',result:null}),busy,{'data-triage-open':true})),
        triagePanel,
        h('details',null,h('summary',null,'查看审查原文'),h('pre',{style:{whiteSpace:'pre-wrap',font:'inherit',maxHeight:320,overflow:'auto'}},value.review.original_text)),
        h('ul',{'aria-label':'合同审查环节',style:{paddingLeft:20}},value.steps.map(step=>h('li',{key:step.id},`${phases[step.phase]}${step.phase==='cross'?'':' 第'+(step.part_no+1)+'段'}：${({queued:'等待',running:'进行中',completed:'已完成',failed:'失败',interrupted:'已中断',cancelled:'已取消'})[step.status]}`,step.error&&h('span',{style:{color:color.danger}},'；'+step.error)))),
        value.issues.length?h('div',null,value.issues.map((issue,index)=>h('article',{key:issue.id,'data-review-issue-id':issue.id,style:{padding:'16px 0',borderTop:'1px solid var(--ds-border)'}},
          h('label',{style:{display:'flex',gap:8,alignItems:'center'}},
            issue.reanchor!=='needs_reanchor'&&h('input',{type:'checkbox','aria-label':'选用修改 '+(index+1),disabled:busy||value.review.status==='running',checked:picked.includes(issue.id),onChange:e=>setPicked(e.target.checked?[...picked,issue.id]:picked.filter(id=>id!==issue.id))}),
            h('label',null,'决策 ',h('select',{value:decisions[issue.id]||issue.decision||'open',disabled:busy,
              onChange:e=>setDecisions({...decisions,[issue.id]:e.target.value})},
              [['open','未决定'],['accepted','接受'],['rejected','拒绝']].map(([key,label])=>h('option',{key,value:key},label)))),
            issue.reanchor==='needs_reanchor'&&h('span',{'data-reanchor':'needs_reanchor',style:{border:`1px solid ${color.border}`,borderRadius:4,padding:'1px 6px',fontSize:12,color:color.danger}},'待重新定位'),
            h('strong',null,`${index+1}. ${phases[issue.source.phase]}${issue.source.phase==='cross'?'':' · 第'+(issue.source.part+1)+'段'}`),
            (()=>{const [label,badgeStyle]=severityBadge(issue.severity);return h('span',{'data-review-severity':issue.severity,style:{border:`1px solid ${color.border}`,borderRadius:4,padding:'1px 6px',fontSize:12,...(issue.severity==='critical'?{borderColor:color.danger,color:color.danger}:{})}},'严重度：'+label)})(),
            // P04-W03（A0066）：客户 standing rules 冲突项出具名待决定徽标（行尾黄色）。
            Array.isArray(issue.sources)&&issue.sources.some(source=>String(source).includes('客户规则冲突'))?h('span',{'data-review-client-rule-conflict':true,style:{border:'1px solid #b8860b',borderRadius:4,padding:'1px 6px',fontSize:12,color:'#8a6d3b'}},'客户规则冲突-待决定'):null),
          h('p',null,'原文：',h('q',null,issue.quote)),h('p',null,'建议改为：',issue.replacement||'（删除所引原文）'),h('p',null,issue.reason),h('p',{className:'nonlit-muted'},'依据待核：'+(issue.sources.join('；')||'未提供法律依据，不据此确认法律结论')),
          h('details',null,h('summary',null,'查看意见来源与联动'),h('p',null,`原文字符 ${issue.start}–${issue.end} · 意见 ${issue.id}`),h('p',null,`模型会话 ${issue.source.threadId} / 回合 ${issue.source.turnId}`),issue.links.length?h('p',null,'关联意见：'+issue.links.join('；')):h('p',null,'未关联其他意见')))),
          h('div',{className:'nonlit-form',style:{marginTop:20}},h('p',{className:'nonlit-muted'},'相互重叠的建议需比较后只选一条。仅将当前勾选项写成Word插入/删除修订。'),h('div',{className:'nonlit-actions'},button('保存所选修订',()=>run(async()=>{await select();setNotice('所选修订已保存')}),busy||value.review.status==='running'),h('label',null,'修订署名',h('input',{'aria-label':'修订署名',value:author,onChange:e=>setAuthor(e.target.value)})),button('导出所选Word修订',download,busy||value.review.status==='running'||!author.trim(),{style:{...primaryControl,opacity:busy||value.review.status==='running'||!author.trim() ? .55 : 1}}),button('导出 CSV',()=>exportTable('csv'),busy||!picked.length||value.review.status==='running'),
          button('导出 TSV',()=>exportTable('tsv'),busy||!picked.length||value.review.status==='running'),
          button('复制 TSV',()=>exportTable('tsv',true),busy||!picked.length||value.review.status==='running'),
          exportError&&button('下载导出错误',()=>downloadContractFile({filename:'export-error.txt',contentType:'text/plain',text:exportError})),
          button('生成 issues 清单',exportIssues,busy||value.review.status==='running'||!value.issues.length||!author.trim(),{'data-review-issues-docx':true,style:{opacity:busy||value.review.status==='running'||!value.issues.length||!author.trim() ? .55 : 1}}))),value.review.last_export.path&&h('p',{'aria-label':'上次合同修订导出'},'上次导出：'+value.review.last_export.path)):
        h('p',{className:'nonlit-muted'},value.review.status==='completed'?'本轮审查未提出修改意见，仍需人工核对合同。':'尚未取得有效意见，失败或取消不会记作审查通过。')):
      jobs.length?h('ul',{'aria-label':'合同审查任务',style:{listStyle:'none',padding:0}},jobs.map(job=>h('li',{key:job.id,style:{borderBottom:'1px solid var(--ds-border)',padding:'10px 0'}},button(job.title,()=>run(()=>open(job.id)),busy),h('span',{className:'nonlit-muted',style:{marginLeft:12}},states[job.status])))):h('p',{className:'nonlit-muted'},'还没有合同审查任务，点击“新建合同审查”读取或粘贴全文。'))
  }
  /* ── P04-W07：用工与合规事项方法族客户端入口（A0301/A0335/A0338/A0341/A0365/A0642/N009）。
     方法全文执行走现壳侧会话（ownerProps.onAskAgent→spawnSideConversation）；本面只做
     输入收集、结构 JSON 回填与结构化登记（/assessments*），不新建执行器、不自动实施建议、
     不默认美国法域（无源测试/未核法源标 UNKNOWN 待核）。 ── */
  const METHOD_REFS = {
    use_case_triage: 'packaging/assets-src/skills/compliance_review/references/use-case-triage.md',
    policy_monitor: 'packaging/assets-src/skills/compliance_review/references/policy-monitor.md',
    policy_diff: 'packaging/assets-src/skills/compliance_review/references/policy-diff.md',
    legal_syllogism: 'packaging/assets-src/skills/legal-syllogism/SKILL.md',
    regulation_implementation: '（N009 内建闸：起草→拟公告→发布证据→实施；无发布证据只记待实施）',
  }
  const ASSESS_KIND_NAMES = { use_case_triage: '用例分诊', policy_monitor: '政策漂移', policy_diff: '规则-政策 diff', legal_syllogism: '法律三段论', regulation_implementation: '制度实施' }
  const ASSESS_STATUS_NAMES = { open: '登记在案', pending_implementation: '已拟公告待实施', implemented: '已实施（发布证据齐备）' }
  const FOUR_STATE_NAMES = { PROCEED: '可进行', PIA_REQUIRED: '需 PIA', DPIA_MANDATORY: '强制 DPIA', STOP: '停止', NEEDS_INFO: '缺源待核（needs_info）' }
  const FACE_NAMES = { policy: '政策 policy', cmp: 'CMP', store_label: '商店标签', consent: '同意流', sector_notice: '行业通知' }

  function WorkerClassificationPanel({ onAskAgent }) {
    const [started,setStarted]=useState('no')
    const [fields,setFields]=useState({workplace:'',control:'',pay:'',tools:'',risk:'',jurisdiction:''})
    const [notice,setNotice]=useState(''),[error,setError]=useState('')
    const field=(label,key,placeholder)=>h('label',null,label,h('input',{'aria-label':'用工分类-'+label,placeholder,value:fields[key],onChange:e=>setFields({...fields,[key]:e.target.value})}))
    const send=()=>{
      setError('')
      if(!onAskAgent){setError('侧会话入口暂不可用');return}
      const lines=['请按 Juscite 技能 skills/contract-domain-labor/references/worker-classification.md（来源 legal-work-methods，Apache-2.0）的逐因素方法分析以下用工事实：按目的分测试、逐因素给出来源表与结构缺口；前瞻建议与既往责任补救分输出；无源测试标 UNKNOWN，不从记忆补齐；不默认美国法域。','是否已开始用工：'+(started==='yes'?'已开工':'未开工'),'实际工作地：'+(fields.workplace||'未提供'),'控制方式：'+(fields.control||'未提供'),'报酬安排：'+(fields.pay||'未提供'),'工具提供：'+(fields.tools||'未提供'),'经济风险承担：'+(fields.risk||'未提供'),'待适用法域/目的：'+(fields.jurisdiction||'未提供（按 UNKNOWN 待核处理）')].join('\n')
      Promise.resolve(onAskAgent(lines)).then(()=>setNotice('已把用工事实发往侧会话；前瞻分析在对话里继续，本表单不保存法律结论。')).catch(e=>setError(e.message||'侧会话未能启动'))
    }
    return h('details',{'data-worker-classification':true,style:{marginTop:14,border:'1px solid var(--ds-border)',borderRadius:6,padding:'10px 12px'}},
      h('summary',null,'用工分类（前瞻闸）'),
      h('p',{className:'nonlit-muted'},'按目的分测试、逐因素来源表；未开工只出前瞻建议；已开工时既往责任另列待办，不以「去找律师」挡律师继续人控研究。'),
      started==='yes'&&h('p',{role:'note','data-worker-classification-past':true,style:{border:'1px solid #b8860b',color:'#8a6d3b',borderRadius:4,padding:'6px 10px'}},'既往工资税费福利/时效问题未涵盖；本面只做前瞻与结构缺口，不覆盖既往责任。'),
      h('div',{className:'nonlit-fields'},h('label',null,'用工状态',h('select',{'aria-label':'用工分类-用工状态',value:started,onChange:e=>setStarted(e.target.value)},[['no','未开工（前瞻）'],['yes','已开工（范围标注+既往待办保留）']].map(([v,l])=>h('option',{key:v,value:v},l)))),field('实际工作地','workplace','如：苏州工业园区（按实际）'),field('控制方式','control','如：排班/考核/工牌'),field('报酬安排','pay','如：计件/月结'),field('工具提供','tools','如：自备/公司配发'),field('经济风险承担','risk','如：盈亏自负/公司承担'),field('待适用法域/目的','jurisdiction','如：中国江苏/成本定性——无源标 UNKNOWN')),
      h('div',{className:'nonlit-actions'},button('用工分类（发侧会话）',send,false,{'data-worker-classification-send':true})),
      notice&&h('p',{role:'status'},notice),error&&h('p',{role:'alert',style:{color:color.danger}},error))
  }

  function AssessmentsPanel({ projectId, caseId, onAskAgent }) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [paste,setPaste]=useState(''),[docxText,setDocxText]=useState(''),[docxResult,setDocxResult]=useState(null),[csvPath,setCsvPath]=useState('')
    const [materials,setMaterials]=useState([])
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const list=async()=>setRows((await api('/assessments/list?project_id='+encodeURIComponent(projectId))).records)
    useEffect(()=>{run(list)},[projectId])
    useEffect(()=>{if(caseId)api('/evidence?caseId='+encodeURIComponent(caseId)).then(v=>setMaterials(v.evidence||[])).catch(()=>{})},[caseId])
    const freshForm=()=>({kind:'use_case_triage',title:'',inputs:[]})
    const setInputRow=(index,key,value)=>setForm(current=>({...current,inputs:current.inputs.map((row,i)=>i===index?{...row,[key]:value}:row)}))
    const save=()=>run(async()=>{
      const saved=await api('/assessments/save',{project_id:projectId,kind:form.kind,title:form.title,method_ref:METHOD_REFS[form.kind],input_refs:form.inputs.filter(r=>r.documentId.trim()).map(r=>({type:r.type,documentId:r.documentId.trim(),revision:r.revision===''?null:Number(r.revision),label:r.label}))})
      setSelected(saved);setForm(null);await list();setNotice('评估已登记；方法全文经侧会话执行后在此回填结构 JSON。')
    })
    const openItem=id=>run(async()=>{setSelected(null);setSelected(await api('/assessments/item?id='+encodeURIComponent(id)))})
    const applyStructure=(endpoint,payload,done)=>run(async()=>{
      const value=await api('/assessments/'+endpoint,{assessmentId:selected.id,expectedRevision:selected.revision,...payload})
      setSelected(value);setPaste('');setNotice(done||'结构化结果已回填')
    })
    const parsePaste=()=>{try{return JSON.parse(paste)}catch{throw Error('粘贴内容不是合法 JSON；把侧会话产出的结构 JSON 原样粘贴')}}
    const generateDocx=()=>run(async()=>{
      if(!docxText.trim())throw Error('请先粘贴制度修订稿全文')
      const value=await api('/assessments/artifact',{assessmentId:selected.id,text:docxText})
      setDocxResult(value.artifact);setSelected(value.assessment);setNotice(value.reused?'已有修订稿登记，未重复生成：'+value.artifact.path:'制度修订稿已生成：'+value.artifact.path)
    })
    const exportCsv=()=>run(async()=>{
      const value=await api('/assessments/index-csv',{assessmentId:selected.id})
      setCsvPath(value.path);setSelected(value.assessment);setNotice('实施索引已生成：'+value.path)
    })
    const methodLine=h('p',{className:'nonlit-muted'},'方法文件（只读引用）：'+(selected?selected.method_ref||'未登记':'按类别自动带出'))
    const needsInfoBanner=activity=>activity.fourState==='NEEDS_INFO'?h('p',{role:'note','data-triage-needs-info':activity.activityId,style:{border:'1px solid #b8860b',color:'#8a6d3b',borderRadius:4,padding:'4px 8px'}},activity.needsInfo||'缺源待核；不认定可进行。'):null
    const detail=()=> {
      const result=selected.result||{},coverage=selected.coverage||{}
      if(selected.kind==='use_case_triage')return h('div',{'data-triage-detail':true},
        h('h3',null,'逐活动四态'),h('p',{className:'nonlit-muted'},'PROCEED 只有 lawBasis 全部已核才认定；house 无触发但法律 mandatory 保持 mandatory；政策更新不自动合法化。'),
        (result.activities||[]).map(activity=>h('div',{key:activity.activityId,style:{borderTop:'1px solid var(--ds-border)',padding:'8px 0'}},
          h('strong',null,activity.activityId),h('span',{style:{marginLeft:8}},FOUR_STATE_NAMES[activity.fourState]||activity.fourState),
          activity.mandatory&&h('span',{'data-triage-mandatory':activity.activityId,style:{marginLeft:8,border:'1px solid var(--ds-border)',borderRadius:4,padding:'1px 6px',fontSize:12}},'法律 mandatory（保持）'),
          needsInfoBanner(activity),
          h('p',{className:'nonlit-muted'},'触发依据：'+((activity.triggers||[]).map(t=>t.ref||t.quote||JSON.stringify(t)).join('；')||'house 无触发')),
          h('p',{className:'nonlit-muted'},'法律依据：'+((activity.lawBasis||[]).map(b=>`${b.documentId}${b.revision?' rev '+b.revision:''}${b.asOf?' @'+b.asOf:''}${b.verified?'（已核）':'（未核·灰标）'}`).join('；')||'未登记法源')),
          h('p',{className:'nonlit-muted'},'依据核验：'+(activity.lawBasisChecked?'全部已核':'存在未核项')))),
        h('div',{className:'nonlit-actions'},h('textarea',{'aria-label':'分诊结构 JSON 回填',rows:4,placeholder:'把侧会话产出的 activities 结构 JSON 粘贴到这里回填',value:paste,onChange:e=>setPaste(e.target.value),style:{...control,flex:'1 1 320px'}}),button('回填分诊结构',()=>{const parsed=parsePaste();applyStructure('triage',{activities:parsed.activities??[]})},busy,{'data-assessments-apply':true})))
      if(selected.kind==='policy_monitor')return h('div',{'data-sweep-detail':true},
        h('h3',null,'漂移扫描覆盖面'),result.note&&h('p',{'data-sweep-note':true,role:'status'},result.note),
        result.blockersNote&&h('p',{role:'note',style:{color:color.danger}},result.blockersNote),
        h('p',{className:'nonlit-muted'},'覆盖日期不冒充覆盖面；失败面持续列未覆盖，不前移已审状态。'),
        h('ul',null,Object.entries(FACE_NAMES).map(([face,label])=>{const state=coverage.faces?.[face];return h('li',{key:face,'data-sweep-face':face},label+'：'+(state?({success:'成功',fail:'失败',unconfigured:'未配置'})[state.lastResult]+'（'+state.lastAt+'）':'未覆盖'))})),
        (coverage.sweeps||[]).map((sweep,i)=>h('p',{key:i,className:'nonlit-muted'},`第 ${i+1} 次扫描（${sweep.at} · ${sweep.mode==='advisable'?'ADVISABLE':'REQUIRED'}）${sweep.artifactId?`产物 ${sweep.artifactId}${sweep.revision?' rev '+sweep.revision:''}`:'无新产物'}：`+(sweep.faces||[]).map(f=>f.name+'='+f.result).join('、'))),
        h('div',{className:'nonlit-actions'},h('textarea',{'aria-label':'漂移扫描结构 JSON 回填',rows:4,placeholder:'粘贴 sweep 结构 JSON（mode/faces/artifactId/revision）',value:paste,onChange:e=>setPaste(e.target.value),style:{...control,flex:'1 1 320px'}}),button('回填扫描记录',()=>{const parsed=parsePaste();applyStructure('sweep',{mode:parsed.mode??'required',faces:parsed.faces??[],artifactId:parsed.artifactId??'',revision:parsed.revision??null})},busy,{'data-assessments-apply':true})))
      if(selected.kind==='policy_diff')return h('div',{'data-diff-detail':true},
        h('h3',null,'规则-政策逐项对照'),
        result.scope&&h('p',{className:'nonlit-muted','data-diff-scope':result.scope.complete?'complete':'partial'},result.scope.note+(result.scope.excluded?.length?'（排除范围：'+result.scope.excluded.map(e=>e.scope+(e.reason?'：'+e.reason:'')).join('；')+'）':'')),
        h('p',{className:'nonlit-muted'},'overdue 只在现行有效且起算日已核法定日出现；撤回/草案不当现义务；未知状态不自动逾期。'),
        h('table',{'aria-label':'规则政策对照表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['规则','政策','缺口','规则状态','责任人','逾期'].map(label=>h('th',{key:label,style:leadCell},label)))),
          h('tbody',null,(result.gaps||[]).map((gap,i)=>h('tr',{key:i,'data-diff-gap':i},
            h('td',{style:leadCell},gap.rule,h('p',{className:'nonlit-muted'},gap.quoteRule||'')),
            h('td',{style:leadCell},gap.policy,h('p',{className:'nonlit-muted'},gap.quotePolicy||'')),
            h('td',{style:leadCell},({none:'无缺口',partial:'部分落实',full:'完全缺口',unknown:'未核'})[gap.gap]||gap.gap),
            h('td',{style:leadCell},({in_force:'现行有效',repealed:'已撤回',draft:'草案',comment_period:'评论期',unknown:'未知'})[gap.status]||gap.status),
            h('td',{style:leadCell},gap.owner||'未指派'),
            h('td',{style:leadCell},gap.overdue?h('span',{'data-diff-overdue':true,style:{color:color.danger}},'已逾期（已核法定日 '+gap.dueDate+'）'):'—'))))),
        h('div',{className:'nonlit-actions'},h('textarea',{'aria-label':'diff 结构 JSON 回填',rows:4,placeholder:'粘贴 diff 结构 JSON（rules/policyIndex）',value:paste,onChange:e=>setPaste(e.target.value),style:{...control,flex:'1 1 320px'}}),button('回填对照结果',()=>{const parsed=parsePaste();applyStructure('diff',{rules:parsed.rules??[],policyIndex:parsed.policyIndex??{state:'missing'}})},busy,{'data-assessments-apply':true})))
      if(selected.kind==='legal_syllogism')return h('div',{'data-syllogism-detail':true},
        h('h3',null,'三段论四步'),h('p',null,'争点：'+(result.issue||'未登记')),
        result.majorPremise&&h('p',null,'大前提（规则与解释）：'+result.majorPremise),
        h('h4',null,'小前提（事实与涵摄）'),h('p',{className:'nonlit-muted'},'事实来源：材料载明/当事人陈述/裁判已认定/律师判断 分字段。'),
        h('ul',null,((result.minorPremise||{}).facts||[]).map(fact=>h('li',{key:fact.factId},fact.factId+'（'+({document:'材料载明',statement:'当事人陈述',adjudicated:'裁判已认定',counsel:'律师判断'})[fact.sourceType]+'）'))),
        h('ol',null,((result.minorPremise||{}).elements||[]).map((element,i)=>h('li',{key:i,'data-syllogism-element':element.element},
          element.element+'：'+(element.subsumption||'未涵摄')+(element.balancing?'（需权衡 balancing——开放性标准，不称数学证明）':''),
          h('p',{className:'nonlit-muted'},'证据样本：'+(element.factIds.join('、')||'无——争议/缺证，不强行判满足')+'；法源：'+element.ruleSource+(element.asOf?' @'+element.asOf:''))))),
        result.conclusion?h('p',{'data-syllogism-conclusion':true},'结论：'+result.conclusion):h('p',{className:'nonlit-muted','data-syllogism-no-conclusion':true},result.balancingNote||'结论待律师权衡后填写；本面不代出。'),
        h('h4',null,'弱点清单 weakLinks'),((result.weakLinks||[]).length?h('ul',null,(result.weakLinks||[]).map((link,i)=>h('li',{key:i},(link.element||'')+'：'+(link.reason||'')))):h('p',{className:'nonlit-muted'},'无已登记弱点。')),
        h('div',{className:'nonlit-actions'},h('textarea',{'aria-label':'三段论结构 JSON 回填',rows:4,placeholder:'粘贴侧会话结构 JSON（issue/majorPremise/facts/elements/conclusion）',value:paste,onChange:e=>setPaste(e.target.value),style:{...control,flex:'1 1 320px'}}),button('回填三段论结构',()=>{const parsed=parsePaste();applyStructure('syllogism',{issue:parsed.issue??selected.title,majorPremise:parsed.majorPremise??'',facts:parsed.facts??[],elements:parsed.elements??[],conclusion:parsed.conclusion??'',weakLinks:parsed.weakLinks??[]})},busy,{'data-assessments-apply':true})))
      if(selected.kind==='regulation_implementation')return h('div',{'data-regulation-detail':true},
        h('h3',null,'实施步骤时间线'),
        result.pendingNote&&h('p',{role:'note','data-regulation-pending':true,style:{border:'1px solid #b8860b',color:'#8a6d3b',borderRadius:4,padding:'4px 8px'}},result.pendingNote),
        h('ol',null,((result.steps||[]).length?(result.steps||[]):[]).map((step,i)=>h('li',{key:i,'data-regulation-step':step.step},(step.step==='drafted'?'起草':step.step==='announced_draft'?'拟公告':'发布')+(step.date?' · '+step.date:'')+(step.evidence?' · 证据：'+(step.evidence.filename||step.evidence.documentId)+(step.evidence.revision?' rev '+step.evidence.revision:''):(step.step==='announced_draft'?' · 已拟公告待实施证据':' · 无证据'))))),
        !(result.steps||[]).length&&h('p',{className:'nonlit-muted'},'尚无实施步骤。'),
        h('h4',null,'职工异议（原文与处理）'),
        (result.objections||[]).length?(result.objections||[]).map((objection,i)=>h('div',{key:i,'data-regulation-objection':i,style:{borderTop:'1px solid var(--ds-border)',padding:'6px 0'}},h('p',null,'异议原文：',h('q',null,objection.originalText)),h('p',{className:'nonlit-muted'},'处理记录：'+(objection.handling||'待处理（不生成同意签名或会议记录）')))):h('p',{className:'nonlit-muted'},'未登记异议。'),
        h('h4',null,'产物'),docxResult&&h('p',{'data-regulation-docx':true},'制度修订稿 DOCX：'+docxResult.path),csvPath&&h('p',{'data-regulation-csv':true},'实施索引 CSV：'+csvPath),
        h('div',{className:'nonlit-form',style:{marginTop:10}},h('label',null,'制度修订稿全文（生成 DOCX 用）',h('textarea',{'aria-label':'制度修订稿全文',rows:4,value:docxText,onChange:e=>setDocxText(e.target.value),style:{...control,width:'100%'}}))),
          h('div',{className:'nonlit-actions'},button('生成制度修订稿 DOCX',generateDocx,busy||!docxText.trim(),{'data-regulation-docx-btn':true,style:busy||!docxText.trim()?{...primaryControl,opacity:.55}:primaryControl}),button('导出实施索引 CSV',exportCsv,busy,{'data-regulation-csv-btn':true})))
      return h('p',{className:'nonlit-muted'},'该类别暂无专属详情渲染。')
    }
    const inputRow=index=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
      h('select',{'aria-label':'第'+(index+1)+'行材料类型',value:form.inputs[index].type,onChange:e=>setInputRow(index,'type',e.target.value)},[['material','材料'],['policy','政策'],['rule','法源'],['assessment','既有评估']].map(([v,l])=>h('option',{key:v,value:v},l))),
      materials.length?h('select',{'aria-label':'第'+(index+1)+'行从证据带出',value:'',onChange:e=>{const row=materials.find(m=>m.id===e.target.value);if(row){setInputRow(index,'documentId',row.id);setInputRow(index,'label',row.name||'')}}},h('option',{value:''},'从证据列表带出…'),materials.map(m=>h('option',{key:m.id,value:m.id},m.name||m.fileName))):null,
      h('input',{'aria-label':'第'+(index+1)+'行documentId',placeholder:'documentId / 材料 ID',style:{...control,flex:'1 1 180px'},value:form.inputs[index].documentId,onChange:e=>setInputRow(index,'documentId',e.target.value)}),
      h('input',{'aria-label':'第'+(index+1)+'行revision',type:'number',min:1,placeholder:'revision',style:{...control,maxWidth:100},value:form.inputs[index].revision,onChange:e=>setInputRow(index,'revision',e.target.value)}),
      h('input',{'aria-label':'第'+(index+1)+'行label',placeholder:'名称',style:{...control,flex:'1 1 140px'},value:form.inputs[index].label,onChange:e=>setInputRow(index,'label',e.target.value)}),
      button('移除第'+(index+1)+'行',()=>setForm(current=>({...current,inputs:current.inputs.filter((_,i)=>i!==index)}),busy,{style:{...control,padding:'4px 8px'}})))
    return h('section',{'data-assessments':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'合规与制度'),button('新建评估',()=>{setForm(freshForm());setSelected(null);setDocxResult(null);setCsvPath('')},busy)),
      h('p',{className:'nonlit-muted'},'用例分诊/政策漂移/规则-政策 diff/法律三段论/制度实施五类结构化登记；方法全文在侧会话执行，此处回填结构 JSON；建议只生成提案，不自动实施。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();save()}},
        h('div',{className:'nonlit-fields'},
          h('label',null,'评估类别',h('select',{'aria-label':'评估类别',value:form.kind,onChange:e=>setForm({...form,kind:e.target.value})},Object.entries(ASSESS_KIND_NAMES).map(([v,l])=>h('option',{key:v,value:v},l)))),
          h('label',null,'评估标题',h('input',{'aria-label':'评估标题',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})}))),
        methodLine,
        h('p',{className:'nonlit-muted'},'输入材料行（documentId/revision/label；未核引用按 UNKNOWN 待核显示，不阻断登记）：'),
        form.inputs.map((_,index)=>inputRow(index)),
        h('div',{className:'nonlit-actions'},button('添加输入材料行',()=>setForm(current=>({...current,inputs:[...current.inputs,{type:'material',documentId:'',revision:'',label:''}]}),busy)),
          h('button',{type:'submit',style:primaryControl,disabled:busy},'保存评估'),button('取消评估草稿',()=>setForm(null),busy)))
      :selected?h('div',null,
        h('div',{className:'nonlit-actions'},button('返回评估列表',()=>setSelected(null),busy),h('strong',null,selected.title),
          h('span',{'data-assessments-kind':selected.kind,style:{border:'1px solid var(--ds-border)',borderRadius:4,padding:'1px 6px',fontSize:12}},ASSESS_KIND_NAMES[selected.kind]||selected.kind),
          h('span',{style:{color:color.muted}},ASSESS_STATUS_NAMES[selected.status]||selected.status)),
        methodLine,
        h('p',{className:'nonlit-muted'},'输入材料：'+((selected.input_refs||[]).map(r=>`${r.documentId}${r.revision?' rev '+r.revision:''}${r.label?'（'+r.label+'）':''}`).join('；')||'未登记')),
        detail())
      :rows.length?h('ul',{'aria-label':'合规与制度评估列表',style:{listStyle:'none',padding:0}},rows.map(row=>h('li',{key:row.id,style:{borderBottom:'1px solid var(--ds-border)',padding:'10px 0'}},
        button(row.title,()=>openItem(row.id),busy),
        h('span',{'data-assessments-kind':row.kind,style:{border:'1px solid var(--ds-border)',borderRadius:4,padding:'1px 6px',fontSize:12,marginLeft:8}},ASSESS_KIND_NAMES[row.kind]||row.kind),
        h('span',{className:'nonlit-muted',style:{marginLeft:8}},ASSESS_STATUS_NAMES[row.status]||row.status))))
        :h('p',{className:'nonlit-muted'},'还没有合规与制度评估；点击「新建评估」登记。'))
  }

  function ApprovalChainPanel({ projectId, caseId, onAskAgent }) {
    const [rows,setRows]=useState([{label:'交易稿',documentId:'',revision:''},{label:'章程',documentId:'',revision:''},{label:'股东/董事名册',documentId:'',revision:''},{label:'董事会决议',documentId:'',revision:''},{label:'授权文件',documentId:'',revision:''}])
    const [report,setReport]=useState(''),[missing,setMissing]=useState(''),[deliverables,setDeliverables]=useState([{label:'审批链审查报告',path:'',documentId:'',kind:'report'}])
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const setRow=(index,key,value)=>setRows(current=>current.map((row,i)=>i===index?{...row,[key]:value}:row))
    const setDeliverable=(index,key,value)=>setDeliverables(current=>current.map((row,i)=>i===index?{...row,[key]:value}:row))
    const chosen=rows.filter(row=>row.documentId.trim())
    const launch=()=>{
      setError('')
      if(!onAskAgent){setError('侧会话入口暂不可用');return}
      if(!chosen.length){setError('先给至少一行材料填 documentId/revision（缺记录先列清单再发，不发空审查）');return}
      const lines=['请按 Juscite 技能 skills/corporate-approvals-review/SKILL.md（来源 mike-workflows，MIT）的 11 类别方法，对下列固定 revision 材料做公司审批链完备性审查：','输出五列（Issue/RecordsChecked/Finding/Risk/RecommendedAction）+四风险等级；没有重大问题也单列「基于所给记录未发现」并附未给记录清单；只对照被选 revision，同名新旧版本不混用；不提供任何自动批准。','材料清单：'+chosen.map(row=>`${row.label}=${row.documentId}${row.revision?' rev '+row.revision:''}`).join('；'),missing.trim()?'未提供记录清单：'+missing.trim():'未提供记录清单：未登记'].join('\n')
      Promise.resolve(onAskAgent(lines)).then(()=>setNotice('审批链审查已发侧会话；报告产出后粘贴回填为服务记录报告。')).catch(e=>setError(e.message||'侧会话未能启动'))
    }
    const saveReport=()=>run(async()=>{
      if(!report.trim())throw Error('先粘贴审查报告全文')
      const value=await api('/nonlit/services/save',{project_id:projectId,title:'审批链审查：'+(chosen[0]?.label||'交易材料'),body:report,status:'done',
        deliverables:deliverables.filter(row=>row.path.trim()||row.documentId.trim()).map(row=>({label:row.label,path:row.path.trim(),documentId:row.documentId.trim(),kind:row.kind}))})
      const savedDeliverables=JSON.parse(value.detail.services[0]?.deliverables_json||'[]')
      setNotice('审查报告已回填为服务记录（含交付物 '+savedDeliverables.length+' 项登记）；无自动批准。')
    })
    return h('section',{'data-approval-chain':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('h2',null,'公司审批链审查'),h('p',{className:'nonlit-muted'},'从项目选交易稿与章程/注册/名册/决议/授权等材料（revision 固定显示）；缺记录先列清单再发；报告回填为服务记录交付物；不提供自动批准按钮。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      h('div',null,rows.map((row,index)=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
        h('input',{'aria-label':'材料行'+(index+1)+'名称',placeholder:'材料名（如 交易稿）',style:{...control,maxWidth:170},value:row.label,onChange:e=>setRow(index,'label',e.target.value)}),
        h('input',{'aria-label':'材料行'+(index+1)+'documentId',placeholder:'documentId',style:{...control,flex:'1 1 200px'},value:row.documentId,onChange:e=>setRow(index,'documentId',e.target.value)}),
        h('input',{'aria-label':'材料行'+(index+1)+'revision（固定）',type:'number',min:1,placeholder:'revision（固定）',style:{...control,maxWidth:130},value:row.revision,onChange:e=>setRow(index,'revision',e.target.value)}),
        button('移除材料行'+(index+1),()=>setRows(current=>current.filter((_,i)=>i!==index)),busy,{style:{...control,padding:'4px 8px'}})))),
      button('添加材料行',()=>setRows(current=>[...current,{label:'',documentId:'',revision:''}]),busy),
      h('label',null,'未提供记录清单（缺章程/名册/授权等在此列出）',h('textarea',{'aria-label':'未提供记录清单',rows:2,value:missing,onChange:e=>setMissing(e.target.value),style:{...control,width:'100%'}})),
      h('div',{className:'nonlit-actions',style:{margin:'8px 0'}},button('发起审批链审查（发侧会话）',launch,busy,{'data-approval-chain-launch':true}),h('span',{className:'nonlit-muted'},'已选材料 '+chosen.length+' 行，revision 固定后不混用同名新旧版。')),
      h('label',null,'审查报告全文（回填）',h('textarea',{'aria-label':'审批链审查报告全文',rows:5,placeholder:'把侧会话产出的五列报告粘贴到这里',value:report,onChange:e=>setReport(e.target.value),style:{...control,width:'100%'}})),
      h('div',null,deliverables.map((row,index)=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
        h('input',{'aria-label':'交付物'+(index+1)+'名称',placeholder:'名称',style:{...control,maxWidth:180},value:row.label,onChange:e=>setDeliverable(index,'label',e.target.value)}),
        h('select',{'aria-label':'交付物'+(index+1)+'类别',value:row.kind,onChange:e=>setDeliverable(index,'kind',e.target.value)},[['report','报告 report'],['checklist','补件清单 checklist']].map(([v,l])=>h('option',{key:v,value:v},l))),
        h('input',{'aria-label':'交付物'+(index+1)+'路径',placeholder:'path（可空）',style:{...control,flex:'1 1 180px'},value:row.path,onChange:e=>setDeliverable(index,'path',e.target.value)}),
        h('input',{'aria-label':'交付物'+(index+1)+'documentId',placeholder:'documentId（可空）',style:{...control,flex:'1 1 180px'},value:row.documentId,onChange:e=>setDeliverable(index,'documentId',e.target.value)}),
        button('移除交付物'+(index+1),()=>setDeliverables(current=>current.filter((_,i)=>i!==index)),busy,{style:{...control,padding:'4px 8px'}})))),
      button('添加交付物行',()=>setDeliverables(current=>[...current,{label:'',path:'',documentId:'',kind:'checklist'}]),busy),
      h('div',{className:'nonlit-actions',style:{marginTop:8}},button('报告回填为服务记录',saveReport,busy||!report.trim(),{'data-approval-chain-save':true,style:busy||!report.trim()?{...primaryControl,opacity:.55}:primaryControl})))
  }

  function SyllogismPanel({ caseId, evidence, onAskAgent }) {
    const [projects,setProjects]=useState([]),[projectId,setProjectId]=useState('')
    const [issue,setIssue]=useState(''),[factIds,setFactIds]=useState([])
    const [ruleDocumentId,setRuleDocumentId]=useState(''),[ruleRevision,setRuleRevision]=useState(''),[asOf,setAsOf]=useState('')
    const [paste,setPaste]=useState(''),[selected,setSelected]=useState(null)
    const [nodes,setNodes]=useState([]),[nodePick,setNodePick]=useState('')
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{
      api('/nonlit').then(v=>{const linked=(v.records||[]).filter(row=>row.case_id===caseId);setProjects(linked.length?linked:v.records||[]);if(linked.length)setProjectId(linked[0].id);else if((v.records||[]).length)setProjectId(v.records[0].id)}).catch(e=>setError(e.message))
      api('/workbench/case?id='+encodeURIComponent(caseId)).then(v=>setNodes(v.nodes||[])).catch(()=>{})
    },[caseId])
    const toggleFact=(id,checked)=>setFactIds(current=>checked?[...current,id]:current.filter(v=>v!==id))
    const build=()=>{
      setError('')
      if(!onAskAgent){setError('侧会话入口暂不可用');return}
      if(!issue.trim()){setError('先填写争点 issue');return}
      const lines=['请按 Juscite 技能 skills/legal-syllogism/SKILL.md（来源 mike-workflows，MIT）的四步方法构建显式法律三段论：规则与解释/未争与争议事实/逐要件涵摄/结论+弱点清单。','输出结构 JSON：{issue, majorPremise, facts:[{factId, sourceType:document|statement|adjudicated|counsel}], elements:[{element, factIds[], ruleSource, asOf, subsumption, balancing?}], conclusion, weakLinks:[{element, reason}]}。','要件无证据样本标 weakLinks 不强行涵摄；开放性标准标 balancing，不强行出结论；每要件引用事实 ID 与 rule source/as_of；证据缺口列 weakLinks（本页可一键转补件任务）。','争点 issue：'+issue.trim(),'事实勾选（evidence ID）：'+(factIds.join('、')||'未勾选'),'法源：'+(ruleDocumentId.trim()||'未填')+(ruleRevision?' rev '+ruleRevision:'')+(asOf?' @'+asOf:'（未就绪按 UNKNOWN 待核）')].join('\n')
      Promise.resolve(onAskAgent(lines)).then(()=>setNotice('三段论构建已发侧会话；产出 JSON 后粘贴回填。')).catch(e=>setError(e.message||'侧会话未能启动'))
    }
    const save=()=>run(async()=>{
      const parsed=JSON.parse(paste)
      const saved=await api('/assessments/save',{project_id:projectId,kind:'legal_syllogism',title:parsed.issue||issue,method_ref:METHOD_REFS.legal_syllogism,input_refs:[{type:'rule',documentId:ruleDocumentId.trim()||'UNKNOWN',revision:ruleRevision===''?null:Number(ruleRevision),label:'法源 @'+(asOf||'UNKNOWN')}],...(parsed.id?{id:parsed.id,expectedRevision:parsed.revision}:{})})
      const value=await api('/assessments/syllogism',{assessmentId:saved.id,expectedRevision:saved.revision,issue:parsed.issue||issue,majorPremise:parsed.majorPremise||'',facts:parsed.facts||[],elements:parsed.elements||[],conclusion:parsed.conclusion||'',weakLinks:parsed.weakLinks||[]})
      setSelected(value);setPaste('');setNotice('三段论已登记；weakLinks 可一键转补件任务。')
    })
    const toTask=link=>run(async()=>{
      if(!nodePick)throw Error('先在下方选择工作节点（补件任务挂在真实节点上）')
      await api('/workbench/node-task',{caseId,nodeId:nodePick})
      setNotice(`弱点「${link.element||''}」已转补件任务（节点 ${nodePick}）；重复点击不覆盖人工内容。`)
    })
    const elements=((selected?.result||{}).minorPremise||{}).elements||[]
    return h('section',{'data-syllogism-panel':true},
      h('h2',null,'法律三段论'),h('p',{style:{color:color.muted}},'显式三段论：逐要件涵摄+缺口标注；事实来源分四类（材料载明/当事人陈述/裁判已认定/律师判断）；开放性标准标 balancing。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      h('form',{onSubmit:e=>{e.preventDefault();build()},style:{display:'grid',gap:10,maxWidth:860}},
        h('label',null,'归属顾问事项（结构化状态落 assessments）',h('select',{'aria-label':'三段论归属事项',value:projectId,onChange:e=>setProjectId(e.target.value)},projects.map(row=>h('option',{key:row.id,value:row.id},row.title+' · '+row.id.slice(-6))))),
        h('label',null,'争点 issue',h('input',{'aria-label':'三段论争点',required:true,value:issue,onChange:e=>setIssue(e.target.value),style:control})),
        h('div',{className:'nonlit-actions'},h('input',{'aria-label':'法源 documentId',placeholder:'法源 documentId（未就绪留空按 UNKNOWN 待核）',style:{...control,flex:'1 1 240px'},value:ruleDocumentId,onChange:e=>setRuleDocumentId(e.target.value)}),
          h('input',{'aria-label':'法源 revision',type:'number',min:1,placeholder:'revision',style:{...control,maxWidth:110},value:ruleRevision,onChange:e=>setRuleRevision(e.target.value)}),
          h('input',{'aria-label':'法源 as_of',type:'date',style:{...control,maxWidth:150},value:asOf,onChange:e=>setAsOf(e.target.value)})),
        h('details',null,h('summary',null,'事实勾选（本案证据材料 '+((evidence||[]).length)+' 件）'),
          (evidence||[]).length?(evidence||[]).map(item=>h('label',{key:item.id,style:{display:'flex',gap:6,alignItems:'center',padding:'2px 0'}},h('input',{type:'checkbox','aria-label':'事实勾选 '+item.name,checked:factIds.includes(item.id),onChange:e=>toggleFact(item.id,e.target.checked)}),item.name||item.fileName)):h('p',{style:{color:color.muted}},'本案暂无登记证据材料。')),
        h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'构建三段论（发侧会话）',{'data-syllogism-build':true}))),
      h('div',{style:{marginTop:12}},h('label',null,'结构 JSON 回填',h('textarea',{'aria-label':'三段论结构 JSON',rows:5,placeholder:'把侧会话产出的结构 JSON 粘贴到这里回填（含 issue/majorPremise/facts/elements/conclusion/weakLinks）',value:paste,onChange:e=>setPaste(e.target.value),style:{...control,width:'100%'}})),
        button('登记三段论',save,busy||!paste.trim(),{'data-syllogism-save':true})),
      selected&&h('div',{'data-syllogism-result':true,style:{marginTop:14,borderTop:'1px solid var(--ds-border)',paddingTop:12}},
        h('h3',null,'四步结构与弱点'),
        selected.result?.majorPremise&&h('p',null,'大前提：'+selected.result.majorPremise),
        h('ol',null,elements.map((element,i)=>h('li',{key:i,'data-syllogism-element':element.element},element.element+'：'+(element.subsumption||'未涵摄')+(element.balancing?'（需权衡）':'')+h('p',{style:{color:color.muted}},'证据样本：'+(element.factIds.join('、')||'无——不强行判满足')+'；法源：'+element.ruleSource+(element.asOf?' @'+element.asOf:''))))),
        selected.result?.conclusion?h('p',{'data-syllogism-conclusion':true},'结论：'+selected.result.conclusion):h('p',{style:{color:color.muted},'data-syllogism-no-conclusion':true},selected.result?.balancingNote||'结论待律师给出。'),
        h('h4',null,'weakLinks（一键转补件任务）'),
        h('div',{className:'nonlit-actions'},h('label',null,'工作节点',h('select',{'aria-label':'补件任务工作节点',value:nodePick,onChange:e=>setNodePick(e.target.value)},h('option',{value:''},'选择真实工作节点'),nodes.map(node=>h('option',{key:node.id,value:node.id},node.name))))),
        (selected.result?.weakLinks||[]).length?h('ul',null,(selected.result?.weakLinks||[]).map((link,i)=>h('li',{key:i,'data-syllogism-weaklink':i},(link.element||'')+'：'+(link.reason||''),button('转补件任务',()=>toTask(link),busy||!nodePick,{'data-syllogism-task':i})))):h('p',{style:{color:color.muted}},'无已登记弱点。')))
  }

  function ConflictFindings({check}) {
    const [facts,setFacts]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const roleNames={CLIENT:'委托方',OPPOSING_PARTY:'对方',THIRD_PARTY:'第三人',CO_LITIGANT:'共同诉讼人',AGENT:'代理人',WITNESS:'证人',OTHER:'其他当事人'},hits=check.hitDetail?.hits||[],groups={direct:'直接风险线索',historical:'历史关联',unknown:'身份或关系待核'},severity={LOW:'一般提示',MEDIUM:'需核实',HIGH:'高风险',BLOCKING:'重点规避'}
    const basis={registered_client_id:'已登记同一主体ID',identifier_text:'登记识别码文字一致',different_identifier_text:'登记识别码文字不同',different_document_types:'证件类型不同，需复核',name_only:'仅名称匹配，身份未核'}
    const inspect=async hit=>{setBusy(true);setError('');setFacts(null);try{if(hit.caseId){const value=await api('/workbench/case?id='+encodeURIComponent(hit.caseId));setFacts({kind:'案件',title:value.case.title,identity:value.case.id,description:[value.case.caseNo,value.case.party,value.case.case_status].filter(Boolean).join(' · '),parties:value.parties.map(row=>row.name+'（'+row.role+'）').join('；')})}else{const value=await api('/clients/profile?id='+encodeURIComponent(hit.clientId));setFacts({kind:'档案',title:value.client.name,identity:value.client.id,description:[value.client.profile.idType,value.client.profile.idNumber,value.client.profile.creditCode,value.client.profile.phone].filter(Boolean).join(' · ')})}}catch(e){setError(e.message)}finally{setBusy(false)}}
    return h('div',{'data-conflict-findings':true,style:{margin:'16px 0'}},h('p',{className:'client-muted'},'以下为本次检索时的登记快照，来源资料按当前库只读核对。姓名或识别码匹配不代替身份核验及利益冲突的专业判断。'),error&&h('p',{role:'alert',style:{color:color.danger}},error),
      hits.length?Object.entries(groups).map(([key,label])=>{const rows=hits.filter(hit=>(hit.classification||'unknown')===key);return rows.length?h('section',{key,'aria-label':label,style:{marginTop:18}},h('h3',null,`${label}（${rows.length}）`),rows.map((hit,index)=>hit.restricted?h('p',{key:index},'受限命中 · '+hit.ourParty+' · '+hit.matchedField):h('article',{key:(hit.sourceId||hit.name)+index,'data-conflict-source-id':hit.sourceId||'',style:{padding:'12px 0',borderTop:'1px solid var(--ds-border)'}},h('strong',null,hit.name),h('span',null,' · '+(severity[hit.severity]||hit.severity)+' · '+(hit.source==='client_roster'?'名册关系未核':roleNames[hit.storedRole]||hit.storedRole||'身份未登记')),h('p',null,hit.reason),h('p',{className:'client-muted'},basis[hit.identity?.basis]||'仅名称匹配，身份未核'),h('p',{className:'client-muted'},hit.caseTitle?hit.caseTitle+' · '+hit.caseId:hit.clientId?'主体ID：'+hit.clientId:hit.caseId?'来源案件：'+hit.caseId:'来源为名册名称，未关联稳定主体ID'),(hit.caseId||hit.clientId)&&button('查看来源资料',()=>inspect(hit),busy,{'aria-label':'查看来源资料 '+(hit.sourceId||index)})))):null}):h('p',{'aria-label':'冲突检索未命中'},'未命中已登记的冲突线索；不等同于法律上不存在冲突。'),
      facts&&h('aside',{'aria-label':'冲突来源资料',style:{padding:14,border:'1px solid var(--ds-border)',marginTop:12}},h('div',{className:'client-actions'},h('strong',null,facts.kind+'：'+facts.title),button('关闭来源资料',()=>setFacts(null))),h('p',{className:'client-muted'},facts.identity),h('p',null,facts.description),facts.parties&&h('p',null,facts.parties)))
  }
  function ConflictApplication({initialClientId,initialCheckId,onBack,roles}) {
    const [query,setQuery]=useState({queryName:'',idNumber:'',idType:'',clientId:initialClientId||'',queryRole:'OPPOSING_PARTY'}),[selected,setSelected]=useState(null),[records,setRecords]=useState([]),[page,setPage]=useState(1),[total,setTotal]=useState(0),[filter,setFilter]=useState(''),[word,setWord]=useState('')
    const [review,setReview]=useState({conclusion:'NEED_INFO',note:'',reviewer:''}),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const show=check=>{const source=check.hitDetail?.query;setQuery({queryName:source?.name||check.queryName,idNumber:source?.idNumber||'',idType:source?.idType||'',clientId:source?.clientId||'',queryRole:source?.role||check.hitDetail?.queryRole||'OPPOSING_PARTY'});setSelected(check);setReview({conclusion:'NEED_INFO',note:'',reviewer:'',...check.hitDetail?.review});setEditing(false)}
    const refresh=async()=>{const result=await api('/conflicts/records?'+new URLSearchParams({q:word,classification:filter,page:String(page)}));setRecords(result.records);setTotal(result.total)}
    useEffect(()=>{run(async()=>{if(initialClientId){const value=(await api('/clients/profile?id='+encodeURIComponent(initialClientId))).client;setQuery(current=>({...current,queryName:value.name,clientId:value.id}))}if(initialCheckId)show((await api('/conflicts/item?id='+encodeURIComponent(initialCheckId))).check)})},[initialClientId,initialCheckId])
    useEffect(()=>{let active=true;api('/conflicts/records?'+new URLSearchParams({q:word,classification:filter,page:String(page)})).then(result=>{if(active){setRecords(result.records);setTotal(result.total)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[word,filter,page])
    const search=()=>run(async()=>{show((await api('/conflicts',{...query,detailed:true})).check);await refresh();setNotice('冲突检索已保存，请核对命中来源并记录专业判断。')})
    const save=()=>run(async()=>{show(await api('/conflicts/resolve',{id:selected.id,...review,expectedRevision:selected.hitDetail?.revision||1}));await refresh();setNotice('专业处置已保存；后续收案仍按当时资料重新检查。')})
    const conclusions={NEED_INFO:'资料不足，继续核实',SAME_SUBJECT:'判断为同一主体，需处理风险',DIFFERENT:'判断为不同主体，记录依据'}
    return h('div',{'data-conflict-workbench':true},h('div',{className:'client-actions'},button('返回当事人档案',onBack,busy),h('h2',null,'冲突检索')),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),h('form',{onSubmit:e=>{e.preventDefault();search()},style:{maxWidth:1100}},h('div',{className:'client-fields'},h('label',null,'拟检索主体名称',h('input',{'aria-label':'拟检索主体名称',readOnly:!!query.clientId,value:query.queryName,onChange:e=>setQuery({...query,queryName:e.target.value})})),h('label',null,'拟收案中的身份',h('select',{'aria-label':'拟收案中的身份',value:query.queryRole,onChange:e=>setQuery({...query,queryRole:e.target.value})},Object.entries(roles).map(([value,label])=>h('option',{key:value,value},label)))),!query.clientId&&h('label',null,'检索证件类型',h('input',{'aria-label':'检索证件类型',value:query.idType,onChange:e=>setQuery({...query,idType:e.target.value})})),!query.clientId&&h('label',null,'检索识别码',h('input',{'aria-label':'检索识别码',value:query.idNumber,onChange:e=>setQuery({...query,idNumber:e.target.value})}))),query.clientId&&h('p',{className:'client-muted'},'按选中主体ID读取当前档案识别信息：'+query.clientId),h('div',{className:'client-actions',style:{marginTop:12}},h('button',{type:'submit',style:primaryControl,disabled:busy},'运行冲突检索'),query.clientId&&button('改为手填主体',()=>setQuery({...query,clientId:'',idNumber:'',idType:''}),busy))),
      selected&&h('section',{'aria-label':'已保存冲突检索',style:{borderTop:'1px solid var(--ds-border)',marginTop:20}},h('h2',null,selected.queryName||'识别码检索'),h('p',{className:'client-muted'},selected.id+' · '+new Date(selected.createdAt).toLocaleString()+' · '+(selected.status==='resolved'?'已记录处置':'待核对')),h(ConflictFindings,{check:selected,key:selected.id}),
        selected.hitDetail?.review&&!editing&&h('div',{'aria-label':'已保存专业处置'},h('h3',null,conclusions[selected.hitDetail.review.conclusion]),h('p',null,selected.hitDetail.review.note),h('p',{className:'client-muted'},'审阅署名：'+selected.hitDetail.review.reviewer)),!editing?button('记录专业处置',()=>setEditing(true),busy):h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:980}},h('div',{className:'client-fields'},h('label',null,'专业判断结论',h('select',{'aria-label':'专业判断结论',value:review.conclusion,onChange:e=>setReview({...review,conclusion:e.target.value})},Object.entries(conclusions).map(([value,label])=>h('option',{key:value,value},label)))),h('label',null,'冲突审阅署名',h('input',{'aria-label':'冲突审阅署名',required:true,value:review.reviewer,onChange:e=>setReview({...review,reviewer:e.target.value})})),h('label',null,'专业判断理由',h('textarea',{'aria-label':'专业判断理由',required:true,rows:4,value:review.note,onChange:e=>setReview({...review,note:e.target.value})}))),h('p',{className:'client-muted'},'填写本次核对的事实与证据。资料不足保留待核；处置记录不会替代后续收案的当场复核。'),h('div',{className:'client-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存专业处置'),button('取消专业处置',()=>{setEditing(false);setReview({conclusion:'NEED_INFO',note:'',reviewer:'',...selected.hitDetail?.review});setNotice('已取消，本次处置未保存')},busy)))),
      h('section',{style:{borderTop:'1px solid var(--ds-border)',marginTop:28,paddingTop:16}},h('h2',null,'历史检索与处置'),h('div',{className:'client-actions'},h('input',{'aria-label':'搜索冲突记录',placeholder:'主体、识别码或处置理由',value:word,onChange:e=>{setWord(e.target.value);setPage(1)},style:control}),h('select',{'aria-label':'筛选冲突线索分类',value:filter,onChange:e=>{setFilter(e.target.value);setPage(1)},style:control},h('option',{value:''},'全部分类'),h('option',{value:'direct'},'直接风险线索'),h('option',{value:'historical'},'历史关联'),h('option',{value:'unknown'},'身份或关系待核'))),records.length?h('ul',{style:{listStyle:'none',padding:0}},records.map(row=>h('li',{key:row.id,style:{padding:'10px 0',borderBottom:'1px solid var(--ds-border)'}},button((row.queryName||'识别码检索')+' · '+row.id,()=>run(async()=>show((await api('/conflicts/item?id='+encodeURIComponent(row.id))).check)),busy),h('span',{className:'client-muted'},' · '+(row.status==='resolved'?'已记录处置':'待核对'))))):h('p',{className:'client-muted'},'当前范围还没有检索记录。'),h('div',{className:'client-actions'},button('上一页冲突记录',()=>setPage(page-1),busy||page<=1),h('span',null,`第${page}页 · 共${total}次检索`),button('下一页冲突记录',()=>setPage(page+1),busy||page*50>=total))))
  }
  function ContactApplication({navigationTarget,onNavigateApplication}={}) {
    const [meta,setMeta]=useState({fields:[],roles:{}}),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[cases,setCases]=useState([])
    const [selected,setSelected]=useState(null),[form,setForm]=useState(null),[link,setLink]=useState(null),[deleting,setDeleting]=useState(false)
    const [query,setQuery]=useState(''),[category,setCategory]=useState(''),[entity,setEntity]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [conflict,setConflict]=useState(false),[conflictId,setConflictId]=useState('')
    // P13-W18：文本解析预览（解析不落库）+ 候选队列（逐条确认保存）+ 邮箱重复黄条提示
    const [parseText,setParseText]=useState(''),[parseResult,setParseResult]=useState(null),[parseChecked,setParseChecked]=useState([]),[parseQueue,setParseQueue]=useState([]),[emailHint,setEmailHint]=useState(null)
    const filters=()=>new URLSearchParams({q:query,category,entityType:entity})
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>{const result=await api('/clients/profiles?'+filters()+'&page='+page);setRows(result.records);setTotal(result.total)}
    const open=async id=>{setSelected(null);setForm(null);setLink(null);setDeleting(false);setSelected(await api('/clients/profile?id='+encodeURIComponent(id)))}
    useEffect(()=>{run(async()=>{const [a,b]=await Promise.all([api('/clients/meta'),api('/workbench/cases')]);setMeta(a);setCases(b.cases)})},[])
    useEffect(()=>{let active=true;api('/clients/profiles?'+filters()+'&page='+page).then(result=>{if(active){setRows(result.records);setTotal(result.total)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[query,category,entity,page])
    useEffect(()=>{const id=navigationTarget?.sourceId;if(id?.startsWith('conflict_')){setConflictId(id);setConflict(true)}else if(id)run(()=>{setConflict(false);return open(id)})},[navigationTarget])
    const edit=row=>{setConflict(false);setForm({name:'',contact:'',note:'',...row,profile:Object.fromEntries(meta.fields.map(field=>[field.key,row?.profile?.[field.key]??(field.options?'unknown':'')]))});setLink(null);setDeleting(false);setError('');setNotice('');setEmailHint(null)}
    const save=()=>run(async()=>{const result=await api(form.id?'/clients/update':'/clients',{...form,...(form.id?{expectedRevision:form.revision}:{})});await refresh();await open(result.id);setNotice('当事人档案已保存');if(parseQueue.length){const [next,...rest]=parseQueue;setParseQueue(rest);edit();applyCandidate(next)}})
    const navigate=(key,target)=>{if(!onNavigateApplication?.(key,target))setError('来源入口暂不可用，请刷新应用入口后重试')}
    const exportRows=format=>run(async()=>{const result=await api('/clients/export?'+filters()+'&format='+format),bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:result.contentType})),anchor=document.createElement('a');anchor.href=url;anchor.download=result.filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice(`已导出当前筛选范围全部${result.count}份档案，包含主体ID。`)})
    const historyNames={lead:'潜在线索',prospect:'意向沟通',converted:'已委托',lost:'已流失',open:'办理中',closed:'已结束',active:'办理中',archived:'已归档'}
    const profileLabel=(key,value)=>{const field=meta.fields.find(field=>field.key===key);return field?.options?.[value]||value||'未登记'}
    // P13-W18（K0177/C101/K0178）：contact 失焦邮箱重复预检（不阻止保存，409 由服务端原样显示）
    const checkContactEmail=value=>{
      if(!value.trim()){setEmailHint(null);return}
      api('/clients/email-check',{contact:value,...(form?.id?{excludeId:form.id}:{})}).then(result=>setEmailHint(result.duplicate)).catch(checkError=>{setEmailHint(null);setError(checkError.message)})
    }
    // P13-W18：勾选候选写入现新建表单 state（不落库，仍需律师点「保存当事人档案」）
    const applyCandidate=candidate=>{
      setForm(current=>({...current,
        name:candidate.name||current.name,
        contact:candidate.phone||current.contact||'',
        profile:{...current.profile,
          ...(candidate.idNumber&&candidate.idType==='id_number'?{idNumber:candidate.idNumber}:{}),
          ...(candidate.idNumber&&candidate.idType==='credit_code'?{creditCode:candidate.idNumber}:{}),
          ...(candidate.phone?{phone:candidate.phone}:{}),
          ...(candidate.address?{address:candidate.address}:{}),
          ...(candidate.entityType!=='unknown'?{entityType:candidate.entityType}:{})}}))
    }
    const fillFromParse=()=>{
      const chosen=(parseResult?.candidates||[]).filter((_,index)=>parseChecked.includes(index))
      if(!chosen.length){setError('请先勾选要填入的候选');return}
      const [first,...rest]=chosen
      edit();applyCandidate(first);setParseQueue(rest)
      setNotice(rest.length?'已填入第 1 位候选；保存成功后将继续填入剩余 '+rest.length+' 位，请逐条确认保存':'候选已填入新建表单（未落库），请核对后点「保存当事人档案」')
    }
    // P13-W18：文本解析预览折叠区（纯预览；残缺字段显示「未识别，可手工补」；unparsed 原文展示）
    const renderParsePreview=()=>h('details',{'aria-label':'从文本解析',style:{marginTop:14}},h('summary',null,'从文本解析'),
      h('p',{className:'client-muted'},'粘贴当事人文本先做逐项候选预览；解析不落库不调模型，残缺字段不补造，确认勾选后仍需点「保存当事人档案」写入。'),
      h('label',null,'当事人文本',h('textarea',{'aria-label':'当事人文本',rows:6,value:parseText,onChange:e=>setParseText(e.target.value),placeholder:'姓名：张三\n电话：…\n证件号：…\n地址：…'})),
      h('div',{className:'client-actions',style:{marginTop:8}},button('解析预览',()=>run(async()=>{const result=await api('/clients/parse-preview',{text:parseText});setParseResult(result);setParseChecked([]);setParseQueue([]);setNotice('解析完成：候选 '+result.count+' 条、未识别块 '+result.unparsed.length+' 个；解析不落库')}),busy||!parseText.trim())),
      parseResult&&h('div',null,
        parseResult.candidates.length?parseResult.candidates.map((candidate,index)=>h('label',{key:index,style:{display:'block',margin:'8px 0',border:'1px solid '+color.border,borderRadius:6,padding:8}},
          h('input',{type:'checkbox','aria-label':'勾选候选'+(index+1),checked:parseChecked.includes(index),onChange:e=>setParseChecked(e.target.checked?[...parseChecked,index]:parseChecked.filter(i=>i!==index))}),
          ' 候选'+(index+1)+' · 姓名 '+(candidate.name||'未识别，可手工补')+' · 电话 '+(candidate.phone||'未识别，可手工补')+' · 证件号 '+(candidate.idNumber||'未识别，可手工补')+(candidate.idType==='id_number'?'（身份证号）':candidate.idType==='credit_code'?'（统一社会信用代码）':'（类型未识别，不猜）')+' · 地址 '+(candidate.address||'未识别，可手工补')+' · 主体类型 '+({organization:'组织',person:'自然人'}[candidate.entityType]||'未识别'))):h('p',{className:'client-muted'},'本段没有可确认的主体候选（缺姓名或名称标签），未写入任何档案。'),
        parseResult.candidates.length?h('div',{className:'client-actions'},button('填入新建表单',fillFromParse,busy)):null,
        parseResult.unparsed.length?h('div',null,h('p',{className:'client-muted'},'以下整块未识别出主体名标签，原样保留，未写入任何档案：'),parseResult.unparsed.map((block,index)=>h('pre',{key:index,style:{whiteSpace:'pre-wrap',fontSize:12,background:color.card,border:'1px solid '+color.border,borderRadius:6,padding:8}},block))):null))
    // P13-W18（K0178）：删除两步确认——第一步读 /clients/profile 详情，确认窗列真实阻断清单与提示候选分区
    const renderDeleteConfirm=()=>deleting&&h('div',{role:'group','aria-label':'确认删除当事人',style:{padding:12,border:'1px solid var(--ds-border)',marginBottom:16}},
      h('p',null,'删除前预检（读取当前档案详情）：以下真实关联会让服务端拒绝删除并保留档案。'),
      selected.links.length?h('div',null,h('p',{style:{color:color.danger}},'不可删除原因：仍以主体ID关联 '+selected.links.length+' 个案件身份，请先解绑。'),h('ul',null,selected.links.map(row=>h('li',{key:row.partyId},row.case.title+' · '+(meta.roles[row.role]||row.role)+' · '+row.case.id)))):h('p',{className:'client-muted'},'暂无以主体ID确认的案件关联。'),
      selected.history.length?h('div',null,h('p',{style:{color:color.danger}},'不可删除原因：仍有 '+selected.history.length+' 条案源/咨询/非诉记录以主体ID关联，删除不会级联移除业务记录。'),h('ul',null,selected.history.map(row=>h('li',{key:row.kind+row.id},row.title+' · '+row.kind+' · '+(historyNames[row.status]||row.status))))):h('p',{className:'client-muted'},'暂无以主体ID关联的案源、咨询或非诉记录。'),
      selected.legacyCandidates.length?h('div',null,h('p',{className:'client-muted'},'另有 '+selected.legacyCandidates.length+' 条候选：仅历史名称匹配，未确认同一主体，不作为删除阻断。')):null,
      h('p',{className:'client-muted'},'服务端仍有关联时删除将被 409 拒绝并原样显示原因。'),
      button('仍要删除',()=>run(async()=>{await api('/clients/delete',{id:selected.client.id});setSelected(null);setDeleting(false);await refresh();setNotice('当事人档案已删除')}),busy),
      button('取消删除当事人',()=>setDeleting(false),busy))
    return h('section',{'data-client-profiles':true,style:{padding:24,height:'100%',overflow:'auto',color:color.text,background:color.background,fontSize:13}},
      h('style',null,'.client-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:12px}.client-fields label{display:grid;gap:6px}.client-fields input,.client-fields textarea,.client-fields select{box-sizing:border-box;font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px;width:100%}.client-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.client-muted{color:var(--ds-text-muted)}'),
      h('header',{className:'client-actions',style:{justifyContent:'space-between',marginBottom:20}},h('div',null,h('h1',{style:{fontSize:22,margin:0}},'当事人'),h('p',{className:'client-muted'},'档案、案件身份与历史往来')),h('div',{className:'client-actions'},button('冲突检索',()=>{setConflictId('');setConflict(true);setError('');setNotice('')},busy),button('新建当事人',()=>edit(),busy,{style:primaryControl}))),error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      conflict?h(ConflictApplication,{initialClientId:selected?.client.id,initialCheckId:conflictId,roles:meta.roles,onBack:()=>setConflict(false)}):form?h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:1100}},h('h2',null,form.id?'编辑当事人档案':'新建当事人档案'),h('div',{className:'client-fields'},h('label',null,'姓名或名称',h('input',{'aria-label':'姓名或名称',required:true,value:form.name,onChange:e=>setForm({...form,name:e.target.value})})),...meta.fields.map(field=>h('label',{key:field.key},field.label,field.options?h('select',{'aria-label':field.label,value:form.profile[field.key],onChange:e=>setForm({...form,profile:{...form.profile,[field.key]:e.target.value}})},Object.entries(field.options).map(([value,label])=>h('option',{key:value,value},label))):h('input',{'aria-label':field.label,value:form.profile[field.key],onChange:e=>setForm({...form,profile:{...form.profile,[field.key]:e.target.value}})}))),h('label',null,'其他联系方式',h('input',{'aria-label':'其他联系方式',value:form.contact||'',onChange:e=>setForm({...form,contact:e.target.value}),onBlur:e=>checkContactEmail(e.target.value)}),emailHint&&h('span',{role:'note',style:{color:'#8a6d3b',fontWeight:600}},'已存在同邮箱档案：'+emailHint.name+'（'+emailHint.id.slice(-6)+' 尾号）')),h('label',null,'当事人备注',h('textarea',{'aria-label':'当事人备注',rows:3,value:form.note||'',onChange:e=>setForm({...form,note:e.target.value})}))),renderParsePreview(),h('p',{className:'client-muted'},'未登记字段可如实留空。同名档案分别保存主体ID，不自动合并。案件身份在关联时单独登记。'),h('div',{className:'client-actions',style:{marginTop:20}},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存当事人档案'),button('取消当事人编辑',()=>{setForm(null);setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'client-actions'},button('返回当事人列表',()=>{setSelected(null);setLink(null);setDeleting(false)},busy),button('编辑当事人档案',()=>edit(selected.client),busy),button('删除当事人档案',()=>run(async()=>{setSelected(await api('/clients/profile?id='+encodeURIComponent(selected.client.id)));setDeleting(true)}),busy)),h('h2',null,selected.client.name),h('p',{className:'client-muted'},'主体ID：'+selected.client.id),
        renderDeleteConfirm(),
        h('div',{className:'client-fields'},meta.fields.map(field=>h('div',{key:field.key,style:{padding:'7px 0',borderBottom:'1px solid var(--ds-border)'}},h('span',{className:'client-muted'},field.label+'：'),profileLabel(field.key,selected.client.profile[field.key]))),h('div',null,'其他联系方式：'+(selected.client.contact||'未登记')),h('div',null,'备注：'+(selected.client.note||'未登记'))),
        h('div',{className:'client-actions',style:{marginTop:24}},h('h2',null,'已确认关联案件'),button('关联既有案件',()=>setLink({caseId:'',role:''}),busy)),link&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{setSelected(await api('/clients/link',{clientId:selected.client.id,...link}));setLink(null);setNotice('案件身份关联已保存')})},style:{maxWidth:760}},h('div',{className:'client-fields'},h('label',null,'关联已有案件',h('select',{'aria-label':'关联已有案件',required:true,value:link.caseId,onChange:e=>setLink({...link,caseId:e.target.value})},h('option',{value:''},'选择案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title)))),h('label',null,'本案当事人身份',h('select',{'aria-label':'本案当事人身份',required:true,value:link.role,onChange:e=>setLink({...link,role:e.target.value})},h('option',{value:''},'选择本案身份'),Object.entries(meta.roles).map(([value,label])=>h('option',{key:value,value},label))))),h('div',{className:'client-actions',style:{marginTop:12}},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存案件身份关联'),button('取消案件关联',()=>setLink(null),busy))),
        selected.links.length?h('ul',null,selected.links.map(row=>h('li',{key:row.partyId,style:{marginBottom:10}},button(row.case.title,()=>navigate('juscite-cases-workbench',{caseId:row.case.id}),busy),h('span',null,' · '+(meta.roles[row.role]||row.role)+' · 登记名称 '+row.nameAtRegistration)))):h('p',{className:'client-muted'},'尚无以主体ID确认的案件关联。'),
        selected.legacyCandidates.length>0&&h('details',null,h('summary',null,'历史同名线索（身份待核）'+selected.legacyCandidates.length+'条'),selected.legacyCandidates.map(row=>h('p',{key:row.case.id},button(row.case.title,()=>navigate('juscite-cases-workbench',{caseId:row.case.id}),busy),'；'+row.basis))),
        h('h2',null,'历史业务往来'),selected.history.length?h('ul',null,selected.history.map(row=>h('li',{key:row.kind+row.id,style:{marginBottom:12}},button(row.title,()=>navigate(row.route,{sourceId:row.id,caseId:row.caseId||undefined}),busy),h('span',{className:'client-muted'},` · ${row.kind} · ${row.date||'日期未登记'} · ${historyNames[row.status]||row.status}`)))):h('p',{className:'client-muted'},'尚无以此主体ID关联的案源、咨询或非诉记录。')):
      h('div',null,h('div',{className:'client-actions'},h('input',{'aria-label':'搜索当事人档案',placeholder:'姓名、识别号、电话或档案字段',value:query,onChange:e=>{setQuery(e.target.value);setPage(1)},style:{...control,flex:'1 1 240px'}}),...['category','entityType'].map(key=>h('select',{key,'aria-label':key==='category'?'筛选档案类别':'筛选主体类型',value:key==='category'?category:entity,onChange:e=>{(key==='category'?setCategory:setEntity)(e.target.value);setPage(1)},style:control},h('option',{value:''},key==='category'?'全部类别':'全部主体类型'),Object.entries(meta.fields.find(field=>field.key===key)?.options||{}).map(([value,label])=>h('option',{key:value,value},label)))),button('导出当事人CSV',()=>exportRows('csv'),busy),button('导出当事人JSON',()=>exportRows('json'),busy)),
        rows.length?h('div',{style:{overflowX:'auto',marginTop:16}},h('table',{'aria-label':'当事人档案表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['姓名或名称 / 主体ID','类型 / 类别','识别信息','联系方式'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.name,()=>run(()=>open(row.id)),busy),h('div',{className:'client-muted'},row.id)),h('td',{style:leadCell},profileLabel('entityType',row.profile.entityType),h('div',{className:'client-muted'},profileLabel('category',row.profile.category))),h('td',{style:leadCell},row.profile.idNumber||row.profile.creditCode||'未登记'),h('td',{style:leadCell},row.profile.phone||row.contact||'未登记')))))):h('p',{className:'client-muted',style:{marginTop:24}},'当前范围还没有当事人档案，可点击“新建当事人”登记。'),h('div',{className:'client-actions',style:{marginTop:16}},button('上一页当事人',()=>setPage(page-1),busy||page<=1),h('span',null,`第${page}页 · 共${total}份档案`),button('下一页当事人',()=>setPage(page+1),busy||page*50>=total))))
  }
  const commLine=(...children)=>h('div',{style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBlock:8}},...children)
  function useCommunication(initial={}){
    const [fields,set]=useState(initial),[error,report]=useState(''),[busy,lock]=useState(false)
    const value=(name,v)=>set(prev=>({...prev,[name]:v}))
    const input=(name,label,type='text')=>h('label',{key:name},label+' ',
      h(type==='textarea'?'textarea':'input',{style:control,type,value:fields[name]??'',autoComplete:type==='password'?'new-password':'off',
        onChange:e=>value(name,e.target.value)}))
    const select=(name,label,options)=>h('label',null,label+' ',h('select',{style:control,value:fields[name]||'',onChange:e=>value(name,e.target.value)},
      ...options.map(id=>h('option',{key:id,value:id},id))))
    const run=async fn=>{report('');lock(true);try{await fn()}catch(e){report(e.message)}finally{lock(false)}}
    const act=(label,fn,disabled=false)=>button(label,()=>run(fn),busy||disabled)
    return {input,select,run,act,fields,value,error:error&&h('p',{role:'alert'},error)}
  }
  const listValues=s=>String(s||'').split(/[,，\s]+/).filter(Boolean)
  function DiscussionPanel({caseId}){
    const {input,fields,run,act,error,value}=useCommunication()
    const [result,set]=useState({members:[],items:[]}),[document,open]=useState(null)
    const refresh=async()=>set(await api('/discussions?'+new URLSearchParams({case_id:caseId})))
    useEffect(()=>{run(refresh)},[caseId])
    return h('details',null,h('summary',null,'案件讨论与提及'),error,
      commLine(input('body','讨论正文','textarea'),h('label',null,'提及成员 ',h('select',{multiple:true,value:fields.principals||[],
        onChange:e=>value('principals',[...e.target.selectedOptions].map(o=>o.value))},
        ...result.members.map(m=>h('option',{key:m.id,value:m.id},m.displayName+' · '+m.id))))),
      commLine(input('document_id','文书 ID（可选）'),input('revision','版本','number'),input('locator','定位'),
        act('发表讨论',async()=>{await api('/discussions/post',{...fields,case_id:caseId});value('body','');await refresh()}),act('刷新讨论',refresh)),
      ...result.items.map(m=>h('article',{key:m.id},h('p',null,m.sender_principal+' · '+m.body),
        m.document_id&&act('查看 '+m.document_id+' r'+m.revision+' '+m.locator,async()=>{
          const res=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/documents/get?'+new URLSearchParams({id:m.document_id,revision:m.revision,caseId}),'GET')
          if(!res.ok)throw Error('无权访问或技术储备原型本不存在')
          open(JSON.parse(res.body).document)
        }),
        ...m.mentions.map(n=>h('span',{key:n.id},' @'+n.mentionee_principal+' · '+n.state+' ',
          act(n.state==='done'?'重开':'办结',async()=>{await api('/discussions/mentions/done',{id:n.id,reopen:n.state==='done'});await refresh()}))))),
      document&&h('section',null,commLine(document.title+' r'+document.revision,button('关闭',()=>open(null))),h('pre',{style:{whiteSpace:'pre-wrap'}},document.content)))
  }
  function FaxPage({caseId}){
    const {input,select,fields,run,act,error,value}=useCommunication({provider:'telnyx',kind:'document'})
    const [jobs,set]=useState([])
    const refresh=async()=>set((await api('/fax?case_id='+encodeURIComponent(caseId))).items)
    useEffect(()=>{run(refresh)},[caseId])
    return h('details',null,h('summary',null,'传真与渠道回执'),error,
      commLine(select('provider','线路',['telnyx','clicksend','twilio']),input('from','发件号码'),input('token','密钥','password')),
      fields.provider==='twilio'?'Twilio Fax 服务已停用':fields.provider==='telnyx'?
        commLine(input('connection_id','连接 ID'),input('public_key','Ed25519 公钥')):
        commLine('仅限已开通传真线路的老账号',input('username','用户名'),input('from_email','发件邮箱'),input('country','国家'),
          h('label',null,h('input',{type:'checkbox',checked:!!fields.legacy,onChange:e=>value('legacy',e.target.checked)}),'已开通')),
      act('保存传真线路',async()=>{await api('/fax/config',fields);value('token','')},fields.provider==='twilio'),
      commLine(input('recipient','收件人'),input('to_number','收件号码'),select('kind','来源',['document','evidence']),input('id','文书或证据 ID'),
        input('revision','版本或证据更新时间','number'),act('预览页数',async()=>{
          const {recipient,to_number,provider,id,revision,kind}=fields
          await api('/fax/preview',{case_id:caseId,recipient,to_number,provider,artifact:{id,revision:Number(revision),kind}})
          await refresh()
        }),act('刷新传真记录',refresh)),
      ...jobs.map(job=>h('article',{key:job.id},commLine(job.provider,job.recipient,job.to_number,job.artifact_id+' r'+job.revision,job.pages+' 页',job.status,job.error_code,
        job.status==='queued'&&act('确认发送传真',async()=>{await api('/fax/send',{id:job.id,revision:job.revision,confirm:true});await refresh()}),
        job.status==='unknown'&&['delivered','failed'].map(status=>act('已核实为 '+status,async()=>{await api('/fax/resolve',{id:job.id,status,checked:true});await refresh()})),
        job.provider==='clicksend'&&job.job_ref&&act('查验回执',async()=>{await api('/fax/callback/clicksend',{id:job.id});await refresh()})),
        h('small',null,job.events.map(e=>e.source+' · '+e.status).join(' → ')))))
  }
  function ChatPage({caseId}){
    const {input,select,fields,run,act,error,value}=useCommunication({provider:'wecom'})
    const [targets,set]=useState([])
    const refresh=async()=>set((await api('/chat?case_id='+encodeURIComponent(caseId))).items)
    useEffect(()=>{run(refresh)},[caseId])
    const bind=async create=>{
      const {provider,account,target,token,threadId,owner,members,robotCode}=fields
      await api('/chat/bind',{case_id:caseId,provider,account,target,token,threadId,owner,members:listValues(members),robotCode,confirm:true,create})
      value('token','');await refresh()
    }
    return h('details',null,h('summary',null,'案件群聊与通知'),error,
      commLine(select('provider','平台',['wecom','dingtalk','feishu','telegram','wechat_personal']),input('account','账号标识'),input('target','群 ID'),input('token','访问令牌','password')),
      fields.provider==='telegram'?commLine('话题在所选超级群范围内可见。',input('threadId','话题 ID')):
        fields.provider==='wechat_personal'?'Windows 个人微信只支持导出后手发':commLine(input('owner','群主 ID'),input('members','成员 ID（逗号分隔）'),fields.provider==='dingtalk'&&input('robotCode','机器人编码')),
      commLine(act('确认绑定现有目标',()=>bind(false)),act('确认新建群或话题',()=>bind(true),fields.provider==='wechat_personal'),act('刷新目标',refresh)),
      commLine(input('text','消息正文','textarea'),input('refs','文书附件 ID:版本（逗号分隔）')),
      ...targets.map(d=>h('section',{key:d.id},commLine(d.name,d.account,d.provider,d.target,d.thread_id,d.binding,
        act('生成投递预览',async()=>{await api('/chat/preview',{destination_id:d.id,text:fields.text,attachments:listValues(fields.refs).map(ref=>{
          const [id,v]=ref.split(':');return {id,revision:Number(v)}
        })});await refresh()},d.binding==='revoked'),
        act('断开',async()=>{await api('/chat/disconnect',{id:d.id});await refresh()},d.binding==='revoked')),
        ...d.deliveries.map(row=>h('div',{key:row.id},h('p',null,row.preview+' · '+row.status),
          ...row.results.map((r,i)=>h('div',{key:i},(i?r.fid+' r'+r.revision:'正文')+' · '+r.status+' '+(r.platform_message_id||r.code||''))),
          d.binding==='manual'?commLine(act('导出投递包',async()=>{
            const pack=await api('/chat/manual',{id:row.id})
            downloadContractFile({filename:'手发投递包.json',text:JSON.stringify(pack,null,2)});await refresh()
          }),act('记录已手发',async()=>{await api('/chat/manual',{id:row.id,confirmManual:true});await refresh()})):
          d.binding==='confirmed'&&['queued','partial'].includes(row.status)&&act(row.status==='partial'?'只重试失败附件':'确认向此目标投递',async()=>{
            await api('/chat/'+(row.status==='partial'?'retry':'send'),{id:row.id,destination_id:d.id,confirm:true});await refresh()
          },row.status==='partial'&&!row.results.some(r=>r.status==='failed')))))))
  }
  function MailTools({account,caseId}){
    const {input,select,fields,act,error}=useCommunication({perm:'read'})
    const [grants,list]=useState([]),[campaign,set]=useState(null),[history,remember]=useState([]),[folders,show]=useState(null)
    const query={account_id:account.id}
    const load=async id=>set(await api('/mail/campaigns/preview?id='+encodeURIComponent(id)))
    const grant=async revoke=>list((await api('/mail/accounts/grant',{...query,perm:fields.perm,principal:fields.principal,revoke})).items)
    return h('section',null,error,
      account.transport==='graph'&&commLine(act('读取 Graph 文件夹',async()=>show(await api('/mail/graph/folders?'+new URLSearchParams(query)))),
        folders&&folders.items.map(f=>h('span',{key:f.id},f.displayName+' · '+f.id)),folders?.error),
      h('details',null,h('summary',null,'共享邮箱授权'),
        commLine(input('principal','成员 ID'),select('perm','权限',['read','receive','send','manage']),
          act('授予',()=>grant(false)),act('撤销',()=>grant(true)),
          act('查看授权',async()=>list((await api('/mail/accounts/acl?'+new URLSearchParams(query))).items))),
        ...grants.map(g=>h('p',{key:g.principal+g.group_id+g.perm},(g.principal||g.group_id)+' · '+g.perm))),
      h('details',null,h('summary',null,'群发 · 逐人确认'),
        commLine(input('contacts','每行填联系人 ID、邮箱、姓名，用逗号分隔','textarea'),input('subject','群发主题'),input('text','正文（姓名用 {{name}}）','textarea')),
        commLine(act('生成逐人预览',async()=>{
          const contacts=fields.contacts.split('\n').filter(Boolean).map(line=>{
            const [id,email,name]=line.split(/[,，]/).map(s=>s.trim());return {id,email,name}
          })
          set(await api('/mail/campaigns/create',{...query,case_id:caseId,contacts,subject:fields.subject,text:fields.text}))
        }),act('查看历史批次',async()=>remember((await api('/mail/campaigns')).items.filter(i=>i.account_id===account.id))),
        ...history.map(i=>act(i.id,()=>load(i.id)))),
        campaign&&h('div',null,commLine(campaign.dedupe,JSON.stringify(campaign.counts),act('刷新群发结果',()=>load(campaign.id))),
          ...campaign.items.map(item=>{
            const apply=async action=>set(await api('/mail/campaigns/'+action,{id:campaign.id,recipient_id:item.id,expectedRevision:item.revision,confirm_send:action!=='cancel'}))
            return h('article',{key:item.id},commLine(item.contact_id,item.email,item.subject,item.status,item.reason),
              h('p',{style:{whiteSpace:'pre-wrap'}},item.text),
              item.attachments?.map(a=>h('span',{key:a.id},a.name+' r'+a.revision)),
              item.status==='ready'&&commLine(act('确认此件',()=>apply('confirm')),act('取消此件',()=>apply('cancel'))),
              item.status==='failed'&&act('核对后重试此件',()=>apply('retry')))
          }))))
  }
  function DraftVersion({draft,setDraft}){
    const {input,fields,act,error}=useCommunication()
    const [templates,set]=useState([])
    const [templateError,report]=useState('')
    useEffect(()=>{api('/mail/templates').then(r=>set(r.items.filter(t=>!t.referenceOnly))).catch(e=>report(e.message))},[])
    return h('details',null,h('summary',null,'固定文书版本与事务模板'),error,templateError,
      commLine(input('id','文书 ID'),input('revision','文书版本','number'),act('添加固定版本',()=>{
        setDraft({...draft,attachments:[...draft.attachments,{id:fields.id,revision:Number(fields.revision),name:fields.id+' r'+fields.revision}]})
      },!draft.case_id||!fields.id||!fields.revision)),
      h('label',null,'事务模板 ',h('select',{value:draft.template_id||'',onChange:e=>setDraft({...draft,template_id:e.target.value,context_snapshot:{}})},
        h('option',{value:''},'普通邮件'),...templates.map(t=>h('option',{key:t.id,value:t.id},t.title)))),
      templates.filter(t=>t.id===draft.template_id).map(t=>h('div',{key:t.id},
        ...[...t.fields,t.url,'expires_at'].filter(Boolean).map(name=>h('label',{key:name},name+' ',
          h('input',{style:control,value:draft.context_snapshot?.[name]||'',onChange:e=>setDraft({...draft,context_snapshot:{...draft.context_snapshot,[name]:e.target.value}})}))),
        act('预览模板',async()=>{const r=await api('/mail/templates/preview',{template_id:t.id,context:draft.context_snapshot});setDraft({...draft,subject:r.subject,text:r.text})}))))
  }
  import {LayoutEditor} from './layout-editor.js'
  function MailApplication({navigationTarget,onNavigateApplication}={}) {
    const [accounts,setAccounts]=useState([]),[cases,setCases]=useState([]),[threads,setThreads]=useState([]),[jobs,setJobs]=useState([])
    const [accountId,setAccountId]=useState(''),[caseId,setCaseId]=useState(''),[query,setQuery]=useState(''),[archive,setArchive]=useState('active')
    const [selected,setSelected]=useState(null),[messageId,setMessageId]=useState(''),[accountForm,setAccountForm]=useState(null),[draft,setDraft]=useState(null)
    const [link,setLink]=useState(null),[confirm,setConfirm]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const current=selected?.messages.find(row=>row.id===messageId),account=accounts.find(row=>row.id===accountId),live=jobs.some(row=>row.status==='running'),targetRef=useRef(null),selectedRef=useRef(null),filtersRef=useRef(null),loadVersion=useRef(0)
    selectedRef.current=selected;filtersRef.current={accountId,caseId,query,archive}
    const names={provider_accepted:'服务商已接纳（非送达）',draft:'草稿',sending:'发送中',sent:'服务器已接纳',partially_sent:'部分收件人被拒',received:'已收取',failed:'未完成',unknown:'接纳状态未知',running:'进行中',completed:'已完成',partial:'部分完成',cancelled:'已取消'}
    const load=async()=>{
      const {accountId,caseId,query,archive}=filtersRef.current,version=++loadVersion.current
      const [a,t,j,c]=await Promise.all([api('/mail/accounts'),api('/mail/threads?'+new URLSearchParams({...(accountId?{account_id:accountId}:{}),...(caseId?{caseId}:{}),q:query,archive})),api('/mail/jobs'+(accountId?'?account_id='+encodeURIComponent(accountId):'')),api('/workbench/cases')])
      if(version!==loadVersion.current||Object.entries({accountId,caseId,query,archive}).some(([key,value])=>filtersRef.current[key]!==value))return
      setAccounts(a.accounts);setThreads(t.threads);setJobs(j.jobs);setCases(c.cases)
    }
    const openThread=async(id,target)=>{const value=await api('/mail/thread?id='+encodeURIComponent(id));setSelected(value);setMessageId(target||value.messages.at(-1)?.id||'');setDraft(null);setLink(null);setConfirm(null)}
    const refreshSelected=async()=>{const id=selectedRef.current?.thread.id;if(id){const value=await api('/mail/thread?id='+encodeURIComponent(id));setSelected(prior=>prior?.thread.id===id?value:prior)}}
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{let active=true;load().catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[accountId,caseId,query,archive])
    useEffect(()=>{if(!navigationTarget?.sourceId){if(navigationTarget?.caseId)setCaseId(navigationTarget.caseId);return}run(async()=>{const result=await api('/mail/message?id='+encodeURIComponent(navigationTarget.sourceId)+(navigationTarget.caseId?'&caseId='+encodeURIComponent(navigationTarget.caseId):''));await openThread(result.thread.id,result.message.id)})},[navigationTarget])
    useEffect(()=>{targetRef.current?.scrollIntoView({block:'center'})},[messageId,selected?.thread.id])
    useEffect(()=>{if(!live)return;let active=true,running=false;const timer=setInterval(async()=>{if(running)return;running=true;try{const value=await api('/mail/jobs'+(accountId?'?account_id='+encodeURIComponent(accountId):''));if(!active)return;setJobs(value.jobs);if(!value.jobs.some(row=>row.status==='running')){await load();await refreshSelected();if(active)setNotice('邮件任务已结束，请核对下方任务回执与邮件状态。')}}catch(e){if(active)setError(e.message)}finally{running=false}},600);return()=>{active=false;clearInterval(timer)}},[live,accountId,selected?.thread.id])
    const freshAccount=()=>({label:'',address:'',smtp_host:'',smtp_port:465,smtp_username:'',smtp_security:'tls',smtp_password:'',imap_host:'',imap_port:993,imap_username:'',imap_security:'tls',imap_password:'',mailbox:'INBOX'})
    const editAccount=row=>{setAccountForm({...freshAccount(),...row,smtp_password:'',imap_password:''});setDraft(null);setConfirm(null);setError('');setNotice('')}
    const compose=(source,reply=false)=>{const id=source?.account_id||accountId||accounts.find(row=>row.status==='active')?.id||'';setDraft({account_id:id,to:reply?source.sender:'',cc:'',bcc:'',subject:reply?'Re: '+source.subject:'',text:reply?'\n\n---- 原邮件 ----\n'+source.content.text:'',attachments:[],case_id:selected?.thread.case_id||caseId,...(reply?{thread_id:selected.thread.id}:{}),...(source?.draft&&!reply?{...source.draft,account_id:id,case_id:selected?.thread.case_id||'',thread_id:selected?.thread.id}:{}),...(source&&['draft','failed'].includes(source.status)&&!reply?{id:source.id,expectedRevision:source.revision}:{})});setAccountForm(null);setConfirm(null);setError('');setNotice('')}
    const saveDraft=()=>run(async()=>{const value=await api('/mail/drafts/save',draft);await load();await openThread(value.thread.id,value.message.id);setNotice('草稿已保存，尚未发送。')})
    const download=async(path)=>{const value=await api(path),bytes=Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:value.contentType||'application/octet-stream'})),anchor=document.createElement('a');anchor.href=url;anchor.download=value.filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('文件已导出：'+value.filename)}
    const importFile=file=>run(async()=>{if(!file)return;if(!accountId)throw Error('请先选择导入所属邮箱');const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.length>64*1024*1024)throw Error('邮件超过64MiB处理边界');let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));const value=await api('/mail/import',{account_id:accountId,case_id:caseId,raw_base64:btoa(binary)});await load();await openThread(value.message.thread_id,value.message.id);setNotice('EML原件已导入；手工导入不等同于邮箱认证来源。')})
    const field=(label,key,form,setter,type='text')=>h('label',null,label,h('input',{'aria-label':label,type,value:form[key]??'',autoComplete:type==='password'?'new-password':'off',onChange:e=>setter({...form,[key]:type==='number'?Number(e.target.value):e.target.value})}))
    const chooseCase=(value,onChange,label='关联案件')=>h('label',null,label,h('select',{'aria-label':label,value,onChange:e=>onChange(e.target.value)},h('option',{value:''},label==='筛选邮件案件'?'全部案件':'未关联案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title))))
    const startJob=(path,body)=>run(async()=>{const value=await api('/mail/'+path,body);setJobs(rows=>[value.job,...rows.filter(row=>row.id!==value.job.id)]);setNotice('任务已提交，正在等待实际协议回执。')})
    return h('section',{'data-mail-workbench':true,style:{height:'100%',overflow:'auto',padding:24,boxSizing:'border-box',fontSize:13,color:color.text,background:color.background}},
      h('style',null,'.mail-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.mail-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.mail-fields label{display:grid;gap:5px}.mail-fields input,.mail-fields select,.mail-fields textarea{font:inherit;padding:8px;border-radius:6px;border:1px solid var(--ds-border);background:var(--ds-panel);color:var(--ds-text);box-sizing:border-box;width:100%}.mail-muted{color:var(--ds-text-muted)}.mail-original{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;font:inherit}.mail-card{padding:16px;border:1px solid var(--ds-border);border-radius:8px;margin-top:12px}'),
      h('header',{className:'mail-actions',style:{justifyContent:'space-between',marginBottom:18}},h('div',null,h('h1',{style:{fontSize:22,margin:0}},'邮件'),h('p',{className:'mail-muted'},'办案往来、草稿与原件')),h('div',{className:'mail-actions'},button('写邮件',()=>compose(),busy,{style:primaryControl}),button('新建邮箱账号',()=>editAccount(),busy),button('刷新邮件',()=>run(async()=>{await load();await refreshSelected()}),busy))),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      accountForm?h('form',{'aria-label':'邮箱账号表单',onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/mail/accounts/save',{...accountForm,...(accountForm.id?{expectedRevision:accountForm.revision}:{})});setAccountForm(null);setAccountId(value.account.id);await load();setNotice(value.partial?.credentials||'邮箱账号已保存，密码仅存入桌面密钥链。')})}},h('h2',null,accountForm.id?'编辑邮箱账号':'新建邮箱账号'),h('div',{className:'mail-fields'},field('邮箱名称','label',accountForm,setAccountForm),field('邮箱地址','address',accountForm,setAccountForm),
          h('label',null,'发信渠道',h('select',{value:accountForm.transport||'smtp',onChange:e=>setAccountForm({...accountForm,transport:e.target.value})},
            ...['smtp','graph','mailgun','sendgrid'].map(id=>h('option',{key:id,value:id},id)))),
          accountForm.transport==='graph'&&h(React.Fragment,null,field('租户','graph_tenant',accountForm,setAccountForm),field('应用 ID','graph_client_id',accountForm,setAccountForm),field('Graph 用户','graph_user',accountForm,setAccountForm)),
          ...['smtp','imap'].map(channel=>h('fieldset',{key:channel,style:{border:'1px solid var(--ds-border)',padding:12,minWidth:0}},h('legend',null,channel.toUpperCase()),h('div',{className:'mail-fields'},field(channel.toUpperCase()+'服务器',channel+'_host',accountForm,setAccountForm),field(channel.toUpperCase()+'端口',channel+'_port',accountForm,setAccountForm,'number'),field(channel.toUpperCase()+'登录账号',channel+'_username',accountForm,setAccountForm),h('label',null,channel.toUpperCase()+'加密方式',h('select',{'aria-label':channel.toUpperCase()+'加密方式',value:accountForm[channel+'_security'],onChange:e=>setAccountForm({...accountForm,[channel+'_security']:e.target.value})},h('option',{value:'tls'},'TLS'),h('option',{value:'starttls'},'STARTTLS'),h('option',{value:'plain'},'明文（仅本机合成测试）'))),field(channel==='smtp'&&accountForm.transport&&accountForm.transport!=='smtp'?'服务密钥':channel.toUpperCase()+'密码或授权码',channel+'_password',accountForm,setAccountForm,'password'),channel==='imap'&&field('IMAP文件夹','mailbox',accountForm,setAccountForm))))),h('p',{className:'mail-muted'},'已有密码留空则保留。远程邮箱必须使用TLS或STARTTLS；保存配置不验证账号、不发送邮件。'),h('div',{className:'mail-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存邮箱账号'),button('取消邮箱编辑',()=>{setAccountForm(null);setNotice('已取消，账号修改未保存。')},busy))):
      draft?h('form',{'aria-label':'邮件草稿表单',onSubmit:e=>{e.preventDefault();saveDraft()}},h('h2',null,draft.id?'编辑草稿':'写邮件'),h('div',{className:'mail-fields'},h('label',null,'发信邮箱',h('select',{'aria-label':'发信邮箱',value:draft.account_id,disabled:!!draft.id||!!draft.thread_id,onChange:e=>setDraft({...draft,account_id:e.target.value})},accounts.filter(row=>row.status==='active').map(row=>h('option',{key:row.id,value:row.id},row.label+' · '+row.address)))),chooseCase(draft.case_id,id=>setDraft({...draft,case_id:id,...(draft.layout?{template_id:'',layout:null,html:'',text:''}:{})}),'草稿关联案件'),draft.case_id&&h(LayoutEditor,{key:draft.case_id,caseId:draft.case_id,api,apply:(row)=>setDraft(old=>old?.case_id===draft.case_id?{...old,
        subject:old.subject||row.title,template_id:'',text:row.text,html:'',layout:{caseId:draft.case_id,id:row.id,revision:row.revision}}:old)}),
        draft.layout?button('改为纯文本',()=>setDraft({...draft,layout:null,template_id:'',html:''})):h(DraftVersion,{draft,setDraft}),...['to','cc','bcc','reply_to','subject'].map(key=>field({reply_to:'回复地址',to:'收件人',cc:'抄送',bcc:'密送',subject:'邮件主题'}[key],key,draft,setDraft)),h('label',{style:{gridColumn:'1/-1'}},'邮件正文',h('textarea',{'aria-label':'邮件正文',readOnly:!!draft.layout,rows:12,value:draft.text,onChange:e=>setDraft({...draft,text:e.target.value})})),h('label',null,'添加附件',h('input',{'aria-label':'添加附件',type:'file',multiple:true,onChange:e=>{const files=[...e.target.files];run(async()=>{const additions=[];for(const file of files){if(file.size>64*1024*1024)throw Error('附件超过64MiB处理边界');const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));additions.push({name:file.name,content_type:file.type||'application/octet-stream',base64:btoa(binary)})}setDraft(value=>({...value,attachments:[...value.attachments,...additions]}))})}}))),draft.attachments.map((row,index)=>h('p',{key:index},row.name,' ',button('移除附件 '+row.name,()=>setDraft({...draft,attachments:draft.attachments.filter((_,i)=>i!==index)}),busy))),h('p',{className:'mail-muted'},draft.account_id?'先保存草稿，再核对并确认发送。草稿不会发信。':'邮箱未配置。选择案件后可编辑模板、导出 HTML 和 JSON，尚未发送。'),h('div',{className:'mail-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy||!draft.account_id},'保存邮件草稿'),button('取消邮件编辑',()=>{setDraft(null);setNotice('已取消，本次草稿修改未保存。')},busy))):
      h(React.Fragment,null,
        h('div',{className:'mail-fields'},h('label',null,'筛选邮箱',h('select',{'aria-label':'筛选邮箱',value:accountId,onChange:e=>{setAccountId(e.target.value);setSelected(null)}},h('option',{value:''},'全部邮箱'),accounts.map(row=>h('option',{key:row.id,value:row.id},row.label+(row.status==='disabled'?'（停用）':''))))),chooseCase(caseId,id=>{setCaseId(id);setSelected(null)},'筛选邮件案件'),h('label',null,'搜索邮件',h('input',{'aria-label':'搜索邮件',placeholder:'主题、正文或往来地址',value:query,onChange:e=>setQuery(e.target.value)})),h('label',null,'邮件归档范围',h('select',{'aria-label':'邮件归档范围',value:archive,onChange:e=>setArchive(e.target.value)},h('option',{value:'active'},'未归档'),h('option',{value:'archived'},'已归档'),h('option',{value:'all'},'全部')))),
        account&&h(MailTools,{key:account.id+caseId,account,caseId}),
        account&&h('div',{className:'mail-card'},h('div',{className:'mail-actions'},h('strong',null,account.label),h('span',null,account.address),button('编辑当前邮箱',()=>editAccount(account),busy),button('验证SMTP',()=>startJob('accounts/verify',{id:account.id,channel:'smtp'}),busy||live||account.status!=='active'||!account.smtp_host),button('验证IMAP',()=>startJob('accounts/verify',{id:account.id,channel:'imap'}),busy||live||account.status!=='active'||!account.imap_host),button('收取邮件',()=>startJob('receive',{account_id:account.id}),busy||live||account.status!=='active'||(!account.imap_host&&account.transport!=='graph')),account.transport==='graph'&&jobs.find(j=>j.account_id===account.id&&j.operation==='receive')?.cursor&&button('继续收取下一页',()=>startJob('receive',{account_id:account.id,cursor:jobs.find(j=>j.account_id===account.id&&j.operation==='receive').cursor}),busy||live),
          button('停用当前邮箱',()=>setConfirm({disable:account}),busy||live||account.status==='disabled')),h('p',{className:'mail-muted'},'密码：SMTP '+(account.smtp_password_configured?'已配置':'未配置')+' · IMAP '+(account.imap_password_configured?'已配置':'未配置')+'；邮箱认证不等同于发件人法律身份认证。'),account.credential_cleanup_pending>0&&button('重试清理旧密码',()=>run(async()=>{const value=await api('/mail/accounts/clean-credentials',{id:account.id});await load();setNotice(value.partial?.credentials||'旧密码已清理。')}),busy),h('label',null,'导入EML原件 ',h('input',{'aria-label':'导入EML原件',type:'file',accept:'.eml,message/rfc822',disabled:busy,onChange:e=>{importFile(e.target.files?.[0]);e.target.value=''}}))),
        !accounts.length?h('div',{className:'mail-card'},h('p',null,'还没有邮箱账号。先保存配置，再验证通道；草稿和手工导入均保留来源。'),button('配置第一个邮箱',()=>editAccount(),busy)):
        selected?h('div',{className:'mail-card'},h('div',{className:'mail-actions'},button('返回邮件列表',()=>{setSelected(null);setConfirm(null)},busy),h('h2',{style:{margin:0}},selected.thread.subject||'未命名邮件'),button(selected.thread.archived?'恢复未归档':'归档邮件线程',()=>run(async()=>{await api('/mail/threads/update',{id:selected.thread.id,expectedRevision:selected.thread.revision,archived:!selected.thread.archived});await openThread(selected.thread.id,messageId);await load();setNotice('邮件归档状态已保存。')}),busy),button('关联邮件案件',()=>setLink(selected.thread.case_id),busy)),
          h('p',{className:'mail-muted'},'关联案件：'+(cases.find(row=>row.id===selected.thread.case_id)?.title||'未关联')+' · 线程ID '+selected.thread.id),selected.thread.case_id&&button('查看关联案件',()=>{if(!onNavigateApplication?.('juscite-cases-workbench',{caseId:selected.thread.case_id}))setError('案件入口暂不可用，请刷新应用入口。')},busy),
          link!==null&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{await api('/mail/threads/update',{id:selected.thread.id,expectedRevision:selected.thread.revision,case_id:link});await openThread(selected.thread.id,messageId);await load();setNotice('邮件案件关联已保存。')})},className:'mail-fields'},chooseCase(link,setLink,'线程关联案件'),h('div',{className:'mail-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存邮件案件关联'),button('取消邮件关联',()=>setLink(null),busy))),
          h('div',{className:'mail-actions',style:{marginTop:14}},selected.messages.map(row=>button((row.business_read?'':'未读 · ')+(row.subject||'未命名邮件')+' · '+(names[row.status]||row.status),()=>setMessageId(row.id),busy,{'aria-label':'打开邮件 '+row.id,'aria-pressed':messageId===row.id}))),
          current&&h('article',{'data-mail-message':current.id,ref:targetRef,style:{marginTop:16}},h('h3',null,current.subject||'未命名邮件'),h('p',null,'发件人：'+current.sender),h('p',null,'收件人：'+current.recipients),h('p',{className:'mail-muted'},'状态：'+names[current.status]+' · 来源：'+({imap:'认证邮箱UID导入',manual_eml:'手工EML（身份未核）',draft:'本地草稿'}[current.source_type]||current.source_type)+' · 原信时间：'+(current.content.date_header||'未登记')),h('p',{className:'mail-muted'},'阅读正文不会自动标记业务已读，通知已读另行管理。服务器接纳不代表送达或阅读。'),h('pre',{className:'mail-original'},current.content.text),current.content.attachments.map((row,index)=>button('下载附件 '+(index+1)+' · '+row.name+(row.verified===false?'（签名未核）':'')+(row.note?' · '+row.note:''),()=>run(()=>download('/mail/attachment?id='+current.id+'&index='+index)),busy)),h('div',{className:'mail-actions',style:{marginTop:18}},button('导出此邮件EML',()=>run(()=>download('/mail/export?id='+current.id)),busy),current.direction==='inbound'&&button(current.business_read?'标为业务未读':'标为业务已读',()=>run(async()=>{await api('/mail/messages/read',{id:current.id,expectedRevision:current.revision,read:!current.business_read});await openThread(selected.thread.id,current.id);await load();setNotice('邮件业务已读状态已保存。')}),busy),current.direction==='inbound'&&button('回复此邮件',()=>compose(current,true),busy),current.direction==='outbound'&&button(['draft','failed'].includes(current.status)?'编辑此草稿':'另存新草稿',()=>compose(current),busy),current.direction==='outbound'&&['draft','failed','partially_sent'].includes(current.status)&&button(current.status==='partially_sent'?'重试被拒收件人':'核对并发送',()=>setConfirm({message:current}),busy||live,{style:primaryControl})),current.status==='unknown'&&h('p',{role:'note',style:{color:color.danger}},'接纳状态未知。请核对服务器后再决定，系统不自动重发；另存草稿将产生新的邮件。'),current.rejected.length>0&&h('p',null,'服务器拒收：'+current.rejected.map(row=>row.address+' ('+row.code+')').join('、')))):
        threads.length?h('table',{'aria-label':'邮件线程表',style:{width:'100%',borderCollapse:'collapse',marginTop:16}},h('thead',null,h('tr',null,['主题','往来 / 状态','案件 / 未读'].map(text=>h('th',{key:text,style:leadCell},text)))),h('tbody',null,threads.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.subject||'未命名邮件',()=>run(()=>openThread(row.id)),busy)),h('td',{style:leadCell},row.last?.sender,h('div',{className:'mail-muted'},names[row.last?.status]||row.last?.status)),h('td',{style:leadCell},cases.find(value=>value.id===row.case_id)?.title||'未关联',h('div',{className:'mail-muted'},`${row.messages}封 · ${row.unread}未读`)))))):
        h('p',{className:'mail-muted',style:{marginTop:24}},'当前范围没有邮件，可写草稿、收取邮件或导入EML原件。')),
      confirm&&h('div',{role:'dialog','aria-label':confirm.disable?'确认停用邮箱':'确认发信',className:'mail-card',style:{borderColor:'var(--ds-accent)'}},confirm.disable?h(React.Fragment,null,h('p',null,'停用邮箱并清理密钥链中的此账号密码？历史邮件保留。'),button('确认停用并清理密码',()=>run(async()=>{const value=await api('/mail/accounts/disable',{id:confirm.disable.id,expectedRevision:confirm.disable.revision});setConfirm(null);await load();setNotice(value.partial?.credentials||'邮箱已停用，密码已清理。')}),busy),button('取消停用邮箱',()=>setConfirm(null),busy)):h(React.Fragment,null,h('h2',null,'确认发送此邮件'),h('p',null,'主题：'+confirm.message.subject),h('p',null,'本次收件人：'+(confirm.message.status==='partially_sent'?confirm.message.rejected.map(row=>row.address):confirm.message.content.recipients).join('、')),h('p',null,'确认后将连接邮箱服务器并提交原件。部分拒收重试只发送给此前被拒收的地址。'),h('div',{className:'mail-actions'},button('确认发送邮件',()=>run(async()=>{const value=await api('/mail/send',{id:confirm.message.id,expectedRevision:confirm.message.revision,confirm_send:true});setConfirm(null);setJobs(rows=>[value.job,...rows]);await refreshSelected();setNotice('发送任务已提交，请等待服务器回执。')}),busy,{style:primaryControl}),button('取消发送邮件',()=>setConfirm(null),busy)))),
      jobs.length>0&&h('details',{open:live,style:{marginTop:24}},h('summary',null,'收发任务与回执（'+jobs.length+'）'),jobs.slice(0,30).map(row=>h('div',{key:row.id,className:'mail-card'},h('div',{className:'mail-actions'},h('strong',null,({receive:'收取邮件',send:'发送邮件',smtp_verify:'验证SMTP',imap_verify:'验证IMAP'}[row.operation]||row.operation)+' · '+names[row.status]),h('span',{className:'mail-muted'},new Date(row.created_at).toLocaleString()),row.scope&&h('span',{className:'mail-muted'},row.scope),row.status==='running'&&button('取消任务 '+row.id,()=>run(async()=>{await api('/mail/jobs/cancel',{id:row.id});await load();await refreshSelected();setNotice('任务已停止，已接纳或已导入的内容保留。')}),busy),['failed','partial','cancelled'].includes(row.status)&&row.operation!=='send'&&button('重试任务 '+row.id,()=>startJob(row.operation==='receive'?'receive':'accounts/verify',row.operation==='receive'?{account_id:row.account_id}:{id:row.account_id,channel:row.operation.startsWith('smtp')?'smtp':'imap'}),busy||live)),row.error&&h('p',null,row.error),row.operation==='receive'&&h('p',{className:'mail-muted'},'本次实际导入 '+row.imported+' 封；UID重试不重复导入。')))))
  }
  function CourierApplication({navigationTarget,onNavigateApplication}={}){
    const labels={preparing:'待寄送',in_transit:'已寄出/跟进中',delivered:'已签收',exception:'异常待处理',cancelled:'已撤销'},[rows,setRows]=useState([]),[cases,setCases]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[materials,setMaterials]=useState([])
    const [query,setQuery]=useState(''),[caseId,setCaseId]=useState(''),[status,setStatus]=useState(''),[sort,setSort]=useState('updated'),[archive,setArchive]=useState('active'),[eventForm,setEventForm]=useState(null),[due,setDue]=useState(''),[remind,setRemind]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[duplicate,setDuplicate]=useState(null),sequence=useRef(0)
    /* P11-W56（A0806）实时轨迹面：查询/刷新/自动刷新开关/凭据配置（key 不回显）。 */
    const [track,setTrack]=useState(null),[phone4,setPhone4]=useState(''),[configure,setConfigure]=useState(null)
    const filters=()=>new URLSearchParams({q:query,...(caseId?{caseId}:{}),status,sort,archive}).toString()
    const refresh=async()=>{const seq=++sequence.current,[value,owners]=await Promise.all([api('/couriers?'+filters()),api('/workbench/cases')]);if(seq===sequence.current){setRows(value.records);setCases(owners.cases)}}
    const open=async(id,scope)=>{setSelected(await api('/couriers/item?id='+encodeURIComponent(id)+(scope?'&caseId='+encodeURIComponent(scope):'')));setForm(null);setEventForm(null);setRemind(false);setDue('');setDuplicate(null);setTrack(null);setPhone4('')}
    const run=async fn=>{setBusy(true);setError('');setNotice('');setDuplicate(null);try{await fn()}catch(e){setError(e.message);setDuplicate(e.payload?.existing||null)}finally{setBusy(false)}}
    useEffect(()=>{refresh().catch(e=>setError(e.message))},[query,caseId,status,sort,archive])
    useEffect(()=>{if(navigationTarget?.sourceId)run(()=>open(navigationTarget.sourceId,navigationTarget.caseId));else if(navigationTarget?.caseId)setCaseId(navigationTarget.caseId)},[navigationTarget])
    const edit=row=>run(async()=>{const value=row||{title:'',case_id:caseId||'',direction:'outbound',carrier:'',tracking_no:'',sender:'',recipient:'',material_note:'',material_ids:[],sent_on:'',received_on:'',status:'preparing',note:''};setMaterials(value.case_id?(await api('/evidence?caseId='+encodeURIComponent(value.case_id))).evidence:[]);setForm({...value,change_reason:''});setEventForm(null);setRemind(false)})
    const field=(label,key,type='text')=>h('label',null,label,h('input',{'aria-label':label,type,value:form[key]||'',onChange:e=>setForm({...form,[key]:e.target.value})}))
    const chooseCase=(value,onChange,label,required=false)=>h('label',null,label,h('select',{'aria-label':label,value,required,onChange:e=>onChange(e.target.value)},h('option',{value:''},required?'选择案件':'全部案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title))))
    const navigate=(page,target)=>{if(!onNavigateApplication?.(page,target))setError('目标应用入口暂不可用，请刷新入口后重试。')}
    const exportRows=format=>run(async()=>{const value=await api('/couriers/export?'+filters()+'&format='+format),bytes=Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:value.contentType})),a=document.createElement('a');a.href=url;a.download=value.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('已导出当前全部筛选范围 '+value.count+' 条人工登记记录。')})
    const queryTrack=()=>run(async()=>{
      if(/顺丰|中通|SF|ZTO/i.test(record.carrier)&&!phone4&&!record.phoneLast4){setError('顺丰/中通查询必须先登记收寄件人手机号后 4 位，本次未发送请求。');return}
      const value=await api('/couriers/query-tracking',{id:record.id,...(phone4?{phone_last4:phone4}:{})})
      setTrack(value.track);setSelected({...selected,record:value.record})
      setNotice('轨迹已更新（来源 provider）。物流签收≠法律送达：人工签收日期与状态仍由律师确认，不自动起算法定期限。')
    })
    const refreshBatch=()=>run(async()=>{
      const value=await api('/couriers/refresh-tracking',caseId?{caseId}:{})
      const ok=value.results.filter(row=>row.status!==undefined).length
      setNotice('本批刷新 '+value.count+' 条：成功 '+ok+'、失败或跳过 '+(value.count-ok)+(value.cancelled?'（已取消）':'')+'；逐单错误见各记录详情的「上次查询错误」。')
    })
    const record=selected?.record
    return h('section',{'data-courier-workbench':true,style:{padding:24,height:'100%',overflow:'auto',boxSizing:'border-box',fontSize:13,color:color.text,background:color.background}},h('style',null,'.courier-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.courier-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.courier-fields label{display:grid;gap:5px}.courier-fields input,.courier-fields select,.courier-fields textarea{box-sizing:border-box;width:100%;font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px}.courier-muted{color:var(--ds-text-muted)}'),
      h('header',{className:'courier-actions',style:{justifyContent:'space-between',marginBottom:20}},h('div',null,h('h1',{style:{fontSize:22,margin:0}},'快递寄收'),h('p',{className:'courier-muted'},'诉讼材料、跟进与签收记录')),h('div',{className:'courier-actions'},button('刷新寄收记录',()=>run(refresh),busy),button('登记寄收',()=>edit(),busy,{style:primaryControl}))),h('p',{role:'note',className:'courier-muted'},'记录均为人工登记；轨迹查询为可选快递100 实时源（需配置凭据，详情页开启），未在线查询的状态和日期不代表承运人外部核验。'),error&&h('p',{role:'alert',style:{color:color.danger}},error),duplicate&&button('打开已有单号记录',()=>run(()=>open(duplicate.id,duplicate.caseId)),busy),notice&&h('p',{role:'status'},notice),
      form?h('form',{'aria-label':'寄收登记表单',onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/couriers/save',{...form,...(form.id?{expectedRevision:form.revision}:{})});setSelected(value);setForm(null);await refresh();setNotice('寄收记录已保存。')})}},h('h2',null,form.id?'修改寄收记录':'登记寄收'),h('div',{className:'courier-fields'},field('寄收主题','title'),chooseCase(form.case_id,id=>run(async()=>{const value=id?await api('/evidence?caseId='+encodeURIComponent(id)):{evidence:[]};setMaterials(value.evidence);setForm({...form,case_id:id,material_ids:[]})}),'寄收关联案件',true),h('label',null,'寄收方向',h('select',{'aria-label':'寄收方向',value:form.direction,onChange:e=>setForm({...form,direction:e.target.value})},h('option',{value:'outbound'},'寄出'),h('option',{value:'inbound'},'收到'))),field('承运人','carrier'),field('快递单号','tracking_no'),field('寄件人','sender'),field('收件人','recipient'),field('材料说明','material_note'),field('寄出日期','sent_on','date'),field('签收日期','received_on','date'),h('label',null,'登记状态',h('select',{'aria-label':'登记状态',value:form.status,onChange:e=>setForm({...form,status:e.target.value})},Object.entries(labels).map(([key,label])=>h('option',{key,value:key},label)))),field('寄收备注','note'),form.id&&field('修改留痕理由','change_reason')),
        h('fieldset',{style:{margin:'16px 0',border:'1px solid var(--ds-border)'}},h('legend',null,'关联本案材料'),materials.length?materials.map(row=>h('label',{key:row.id,style:{display:'block',margin:8}},h('input',{type:'checkbox','aria-label':'选择材料 '+row.name,checked:form.material_ids.includes(row.id),onChange:e=>setForm({...form,material_ids:e.target.checked?[...form.material_ids,row.id]:form.material_ids.filter(id=>id!==row.id)})}),' '+row.name)):h('p',{className:'courier-muted'},'本案尚无已登记材料。可先填写材料说明，再到案件证据页登记后关联。')),h('div',{className:'courier-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存寄收记录'),button('取消寄收编辑',()=>{setForm(null);setNotice('已取消，本次寄收修改未保存。')},busy))):
      record?h('article',{'data-courier-record':record.id},h('div',{className:'courier-actions'},button('返回寄收列表',()=>{setSelected(null);setEventForm(null);setRemind(false)},busy),button('修改寄收记录',()=>edit(record),busy),button(record.archived?'恢复寄收记录':'归档寄收记录',()=>run(async()=>{setSelected(await api('/couriers/archive',{id:record.id,expectedRevision:record.revision,archived:!record.archived}));await refresh();setNotice('寄收归档状态已保存，原件和历史保留。')}),busy)),h('h2',null,record.title),h('p',null,record.carrier+' · '+(record.tracking_no||'单号未登记')+' · '+labels[record.status]),h('p',null,'案件：'+(selected.case?.title||'案件已不可读取')),h('p',null,(record.direction==='outbound'?'寄出':'收到')+' · 寄件人 '+(record.sender||'未登记')+' · 收件人 '+(record.recipient||'未登记')),h('p',null,'寄出日期：'+(record.sent_on||'未登记')+' · 签收日期：'+(record.received_on||'未登记')),h('p',{style:{whiteSpace:'pre-wrap'}},record.material_note),h('p',{style:{whiteSpace:'pre-wrap'}},record.note),
        h('fieldset',{'data-courier-tracking':true,style:{marginTop:16,border:'1px solid var(--ds-border)'}},h('legend',null,'实时轨迹（快递100；物流签收≠法律送达，签收日期与待办仍由律师确认）'),
          h('p',{className:'courier-muted'},'轨迹来源：'+(record.tracking_source==='provider'?'快递100 实时查询':'人工登记（尚未在线查询）')+' · 手机号后 4：'+(record.phoneLast4||'未登记')+' · 上次查询：'+(record.lastPolledAt?new Date(record.lastPolledAt).toLocaleString():'未查询')+(record.autoRefresh?' · 自动刷新已开启':' · 自动刷新关闭')+(record.lastError?' · 上次查询错误：'+record.lastError:'')),
          track&&h('div',null,h('p',null,'状态：'+track.stateText+'（state '+track.state+'）· 查询时间 '+new Date(track.pollTime).toLocaleString()),track.nodes.length?h('ol',null,track.nodes.map((node,i)=>h('li',{key:i},node.time+' '+node.context))):h('p',{className:'courier-muted'},'该单号暂无轨迹节点。')),
          h('div',{className:'courier-actions'},h('label',null,'手机号后 4 位 ',h('input',{'aria-label':'收寄件人手机号后4位',maxLength:4,value:phone4,style:{maxWidth:90},onChange:e=>setPhone4(e.target.value.replace(/\D/g,''))})),button('查询轨迹',queryTrack,busy),button('手动刷新本批',refreshBatch,busy),h('label',null,h('input',{type:'checkbox','aria-label':'自动刷新开关',checked:!!record.autoRefresh,onChange:e=>run(async()=>{setSelected(await api('/couriers/auto-refresh',{id:record.id,enabled:e.target.checked,expectedRevision:record.revision}))})}),' 自动刷新')),
          configure?h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/couriers/configure-tracking',configure);setConfigure(null);setNotice(value.note||'查询凭据已保存（key 不回显）。')})},className:'courier-fields',style:{marginTop:10}},h('label',null,'快递100 customer',h('input',{'aria-label':'快递100 customer',value:configure.customer||'',onChange:e=>setConfigure({...configure,customer:e.target.value})})),h('label',null,'快递100 key',h('input',{'aria-label':'快递100 key',type:'password',value:configure.key||'',onChange:e=>setConfigure({...configure,key:e.target.value})})),h('div',{className:'courier-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存查询凭据'),button('取消配置',()=>setConfigure(null),busy))):button('配置查询凭据',()=>setConfigure({customer:'',key:''}),busy),
          h('p',{className:'courier-muted'},'查询失败时旧快照与错误保留可查（HTTP 状态/业务返回码透传）；未配置凭据或缺手机号后 4 位时零请求。')),
        h('h3',null,'关联材料'),selected.materials.length?selected.materials.map(row=>h('p',{key:row.id},row.available?button('定位案件材料 '+row.name,()=>navigate('juscite-cases-workbench',{caseId:record.case_id,sourceId:row.id}),busy):row.id+' · '+row.reason)):h('p',{className:'courier-muted'},'未关联材料原件，可在修改记录时选择本案实际证据。'),
        h('div',{className:'courier-actions',style:{marginTop:20}},button('记录跟进事件',()=>{setEventForm({kind:'note',event_on:'',note:''});setRemind(false)},busy||record.archived),button('生成跟进待办',()=>{setRemind(true);setEventForm(null);setDue('')},busy||record.archived||['delivered','cancelled'].includes(record.status)),record.task_id&&button('查看跟进待办',()=>navigate('butler-tasks',{caseId:record.case_id,sourceId:record.task_id}),busy),record.node_id&&button('查看跟进工作节点',()=>navigate('juscite-cases-workbench',{caseId:record.case_id,sourceId:record.node_id}),busy)),record.task_error&&h('p',{role:'note',style:{color:color.danger}},record.task_error),record.task_id&&h('p',{className:'courier-muted'},'已关联真实待办 '+record.task_id+'；事项状态以待办模块为准。签收或撤销快递不自动完成律师工作。'),
        eventForm&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{setSelected(await api('/couriers/events/add',{id:record.id,expectedRevision:record.revision,...eventForm}));setEventForm(null);await refresh();setNotice('跟进事件已保存，来源为人工登记。')})},className:'courier-fields',style:{marginTop:16}},h('label',null,'跟进类型',h('select',{'aria-label':'跟进类型',value:eventForm.kind,onChange:e=>setEventForm({...eventForm,kind:e.target.value})},Object.entries({note:'跟进备注',dispatched:'寄出登记',in_transit:'途中跟进',delivered:'签收登记',exception:'异常记录',cancelled:'撤销登记'}).map(([key,label])=>h('option',{key,value:key},label)))),h('label',null,'事件发生日期',h('input',{'aria-label':'事件发生日期',type:'date',value:eventForm.event_on,onChange:e=>setEventForm({...eventForm,event_on:e.target.value})})),h('label',null,'跟进内容',h('textarea',{'aria-label':'跟进内容',rows:3,required:true,value:eventForm.note,onChange:e=>setEventForm({...eventForm,note:e.target.value})})),h('div',{className:'courier-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存跟进事件'),button('取消跟进事件',()=>setEventForm(null),busy))),
        remind&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/couriers/reminder',{id:record.id,expectedRevision:record.revision,due});setSelected(value);setRemind(false);await refresh();setNotice(value.partial?.task||(value.task?.status==='cancelled'?'原待办已由用户取消，已保留其状态，不会恢复。':'真实待办已关联，重试不覆盖待办模块中的人工修改。'))})},style:{marginTop:16}},h('p',{className:'courier-muted'},'明确日期后建立一个真实案件工作节点并交由待办模块派生；重试复用原节点/事项，不会替你改期或恢复已取消事项。'),h('label',null,'快递跟进日 ',h('input',{'aria-label':'快递跟进日',type:'date',required:true,value:due,style:control,onChange:e=>setDue(e.target.value)})),h('div',{className:'courier-actions',style:{marginTop:10}},h('button',{type:'submit',style:primaryControl,disabled:busy},'确认生成跟进待办'),button('取消生成跟进待办',()=>setRemind(false),busy))),
        h('h3',{style:{marginTop:24}},'登记与修改历史'),h('ol',null,selected.events.map(row=>h('li',{key:row.id,style:{margin:'12px 0'}},h('strong',null,({registered:'初次登记',edit:'修改记录',archive:'归档变更',reminder:'跟进待办',note:'跟进备注',dispatched:'寄出登记',in_transit:'途中跟进',delivered:'签收登记',exception:'异常记录',cancelled:'撤销登记'}[row.kind]||row.kind)+' · '+(row.event_on||'发生日期未登记')),h('p',{style:{whiteSpace:'pre-wrap'}},row.detail.note||row.detail.reason|| (row.kind==='archive'?(row.detail.archived?'已归档':'已恢复'):'本次请求跟进日：'+row.detail.due)),row.kind==='edit'&&h('p',{className:'courier-muted'},'单号：'+(row.detail.before.tracking_no||'未登记')+' → '+(row.detail.after.tracking_no||'未登记')+'；状态：'+labels[row.detail.before.status]+' → '+labels[row.detail.after.status]),h('small',{className:'courier-muted'},'记录于 '+new Date(row.created_at).toLocaleString()))))):
      h(React.Fragment,null,h('div',{className:'courier-fields'},h('label',null,'搜索寄收记录',h('input',{'aria-label':'搜索寄收记录',value:query,placeholder:'主题、单号、承运人或材料说明',onChange:e=>setQuery(e.target.value)})),chooseCase(caseId,setCaseId,'筛选寄收案件'),h('label',null,'筛选寄收状态',h('select',{'aria-label':'筛选寄收状态',value:status,onChange:e=>setStatus(e.target.value)},h('option',{value:''},'全部状态'),Object.entries(labels).map(([key,label])=>h('option',{key,value:key},label)))),h('label',null,'寄收排序',h('select',{'aria-label':'寄收排序',value:sort,onChange:e=>setSort(e.target.value)},Object.entries({updated:'最近修改',sent:'寄出日期',received:'签收日期',title:'主题'}).map(([key,label])=>h('option',{key,value:key},label)))),h('label',null,'寄收归档范围',h('select',{'aria-label':'寄收归档范围',value:archive,onChange:e=>setArchive(e.target.value)},h('option',{value:'active'},'未归档'),h('option',{value:'archived'},'已归档'),h('option',{value:'all'},'全部')))),h('div',{className:'courier-actions',style:{marginTop:14}},button('导出寄收JSON',()=>exportRows('json'),busy),button('导出寄收CSV',()=>exportRows('csv'),busy),h('label',null,'导入寄收JSON ',h('input',{'aria-label':'导入寄收JSON',type:'file',accept:'.json,application/json',disabled:busy,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)run(async()=>{const value=JSON.parse(await file.text()),result=await api('/couriers/import',value);await refresh();setNotice('已导入 '+result.count+' 条人工记录，未声明外部核验。')})}}))),rows.length?h('table',{'aria-label':'寄收记录表',style:{width:'100%',borderCollapse:'collapse',marginTop:16}},h('thead',null,h('tr',null,['寄收主题 / 案件','承运人 / 单号','登记状态 / 日期'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'courier-muted'},cases.find(value=>value.id===row.case_id)?.title||row.case_id)),h('td',{style:leadCell},row.carrier,h('div',null,row.tracking_no||'单号未登记')),h('td',{style:leadCell},labels[row.status],h('div',{className:'courier-muted'},'寄出 '+(row.sent_on||'未登记')+' · 签收 '+(row.received_on||'未登记'))))))):h('p',{className:'courier-muted',style:{marginTop:24}},'当前范围没有寄收记录。点击“登记寄收”记录材料与跟进。')))
  }
  const COMPLIANCE_METHOD_FIELDS = {
    'pipl-cross-border-triage': { group: 'PIPL', label: 'PIPL 出境路径分诊（Art.38–40 与 2024 出境规定）',
      facts: [['CIIO','是否关基运营者（CIIO）'],['sensitive','是否含敏感个人信息（PIPL Art.28）'],['important','是否已被识别/通知为重要数据'],['annualCount','本自然年出境人数（去重自然人数）'],['FTZ','自贸区负面清单情形（Art.6）'],['exemption','出境规定 Art.5 豁免枝'],['sourceAsOf','数字来源与核验时点']],
      draft: [['path','路径结论（安全评估/标准合同/认证/免三机制）'],['Art39','Art.39 告知与单独同意开项'],['Art55','Art.55(4) 影响评估待办']],
      required: ['CIIO','annualCount'], citations: 'PIPL Art.4/28/38/39/40/55(4)；出境规定 Art.3/5/6/7/8/9' },
    'pipl-impact-assessment': { group: 'PIPL', label: 'PIPL 55-56 条影响评估（PIPIA）',
      facts: [['trigger5','五强制触发器逐项事实与依据']],
      draft: [['purposeNecessity','处理目的必要合法评估'],['rightsRisk','对个人权益影响与安全风险'],['measures','保护措施是否合法有效与风险匹配'],['residualAcceptance','剩余风险接受'],['processingRecord','处理记录'],['retention','记录保存（不少于三年）']],
      required: ['trigger5'], citations: 'PIPL Art.55/56；Art.5（豁免出境仍评估）' },
    'pipl-incident-notification': { group: 'PIPL', label: 'PIPL 57 条事件通知树',
      facts: [['occurredOrMay','已发生或可能发生泄露'],['type','泄露/篡改/丢失类型与证据'],['remedial','已采取补救措施'],['authority','个人信息保护部门/主管部门'],['individualException','Art.57 例外（措施有效避免损害）'],['overlays','行业叠加期限']],
      draft: [['notices','部门通知/个人通知草稿'],['internalRecord','内部记录']],
      required: ['occurredOrMay','authority'], citations: 'PIPL Art.57 及其例外' },
    'pipl-individual-rights-requests': { group: 'PIPL', label: 'PIPL 44-50 条权利请求处理',
      facts: [['receiptDate','请求收件日'],['right','主张权利（Art.44–50）'],['identityEvidence','身份核验步骤与证据'],['Article47','Art.47 删除事由核对'],['refusalBasis','拒绝依据（Art.50 须说明）'],['deadlineSource','期限来源']],
      draft: [['actualAction','实际处理'],['reply','回复草稿']],
      required: ['receiptDate','right'], citations: 'PIPL Art.44–50、Art.47、Art.50' },
    'gdpr-breach-notification': { group: 'GDPR', label: 'GDPR 33-34 条泄露通知决策树',
      facts: [['incident','事故与类型（保密/完整/可用）'],['awareness','controller 知悉时刻（ISO，72h 自此起算）'],['timezone','时区'],['risk','风险评级（无/有/高风险）']],
      draft: [['Article33','监管机构通知草稿（Art.33）'],['Article34','数据主体沟通判定（Art.34）'],['phases','分阶段补充'],['register','内部登记（Art.33(5)）'],['actualReceipt','实际通知/接收记录']],
      required: ['awareness'], citations: 'GDPR Art.4(12)/33/34；EDPB Guidelines 9/2022' },
    'gdpr-data-subject-requests': { group: 'GDPR', label: 'GDPR 数据主体请求处理（Art.12、15–22）',
      facts: [['originalReceipt','原始收件日（补件不重置）'],['identityNeeded','身份补件必要性（EDPB 01/2022）'],['right','主张权利（Art.15–22）'],['exemption','豁免/拒绝依据'],['exportSource','实际持有系统导出来源']],
      draft: [['monthDeadline','一个月期限（服务端按日历月计算）'],['extensionNotice','延长告知（首月内）'],['outcome','处理结果']],
      required: ['originalReceipt','right'], citations: 'GDPR Art.12/15–22；EDPB Guidelines 01/2022；Reg (EEC) No 1182/71' },
    'gdpr-dpia': { group: 'GDPR', label: 'GDPR DPIA 阈值判定与起草（Art.35）',
      facts: [['thresholdRoutes','WP248/Art.35(3) 阈值枝'],['nationalList','成员国监管黑名单'],['criteria9','九准则逐项']],
      draft: [['pillars4','Art.35(7) 四段草稿'],['DPO','DPO 意见'],['consultation','Art.36 事前咨询判定'],['residualRisk','剩余风险']],
      required: ['thresholdRoutes'], citations: 'GDPR Art.35(3)/35(7)/36；WP248' },
    'eu-ai-act-triage': { group: 'EU AI Act', label: 'EU AI Act 八问分流（Reg (EU) 2024/1689）',
      facts: [['systemPurpose','系统用途'],['definition','是否 AI 系统（Art.3(1)）'],['prohibitions','禁止行为核对（Art.5）'],['highRisk','高风险（Annex I/III）'],['GPAI','通用目的模型（Chapter V）'],['transparency','透明义务（Art.50）'],['operator','运营者角色（provider/deployer 等）'],['Article25','Art.25 重认定'],['FRIA','基本权利影响评估（Art.27）']],
      draft: [['dateMap','义务图与期限（按分析日重算保历史）']],
      required: ['definition'], citations: 'Reg (EU) 2024/1689 Art.3(1)/5/6+Annex I/III/Ch.V/50/25/27' },
    'nis2-compliance-triage': { group: 'NIS2', label: 'NIS2 范围与义务分诊（Directive (EU) 2022/2555）',
      facts: [['memberState','成员国'],['transposition','转置状态（置前待查）'],['sector','行业（Annex I/II）'],['size','规模（人数/营业额）'],['essentialOrImportant','essential/important'],['measures10','Art.21(2) 十项措施'],['awareness','事件知悉时刻'],['parallelClocks','并行时钟（NIS2 与 GDPR 独立）']],
      draft: [['management','管理层义务与罚则（Art.20/34）']],
      required: ['memberState','sector'], citations: 'NIS2 Art.2+Annex I/II、21(2)、23、20、34' },
  }
  const complianceGroupOf = (framework) => framework.startsWith('pipl') ? 'PIPL' : framework.startsWith('gdpr') ? 'GDPR' : framework === 'eu-ai-act-triage' ? 'EU AI Act' : 'NIS2'
  function CompliancePanel({ projectId, caseId }) {
    const [rows,setRows]=useState([]),[framework,setFramework]=useState(''),[selected,setSelected]=useState(null)
    const [wizard,setWizard]=useState(null),[editing,setEditing]=useState(null),[confirmSend,setConfirmSend]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>{const q=new URLSearchParams({caseId:caseId||''});if(framework)q.set('framework',framework);const value=await api('/compliance/matters?'+q);setRows(value.matters)}
    const open=async id=>{const value=await api('/compliance/matters/item?id='+encodeURIComponent(id));setSelected(value.matter);setEditing(null);setConfirmSend(null)}
    useEffect(()=>{run(refresh)},[framework])
    const groups=['PIPL','GDPR','EU AI Act','NIS2']
    const wizardFields=wizard?[...COMPLIANCE_METHOD_FIELDS[wizard.framework].facts,...COMPLIANCE_METHOD_FIELDS[wizard.framework].draft]:[]
    const wizardStep=wizardFields[wizard?.step]
    const show=(matter)=>setSelected(matter)
    const saveWizard=()=>run(async()=>{const value=await api('/compliance/matters',{framework:wizard.framework,title:wizard.title,caseId:caseId||'',facts:wizard.facts,draft:wizard.draft,createdBy:wizard.createdBy||''});setWizard(null);show(value.matter);await refresh();setNotice('合规事项已建立；缺关键事实处以缺口卡保留，不给结论。')})
    const saveEdit=()=>run(async()=>{try{const value=await api('/compliance/matters/update',{id:editing.id,expectedRevision:editing.revision,facts:editing.facts,draft:editing.draft,decision:editing.decision});show(value.matter);setEditing(null);await refresh();setNotice(value.matter.toVerify?'已保存；存在 [TO VERIFY] 待核项，不能标记已决定/已外发。':'已保存。')}catch(e){if(e.payload?.code==='revision_conflict')setError(e.message+'（当前表单已保留，请刷新核对后再提交）');else throw e}})
    const mark=(state)=>run(async()=>{const value=await api('/compliance/matters/update',{id:selected.id,expectedRevision:selected.revision,decision:{state,by:selected.decision?.by||'',note:selected.decision?.note||''}});show(value.matter);setConfirmSend(null);await refresh();setNotice(state==='sent'?'已登记为人工外发；发送沿现邮件确认流，系统不自动外发。':'已登记人工决定。')})
    const download=()=>run(async()=>{const value=await api('/compliance/matters/export?'+new URLSearchParams({caseId:caseId||'',...(framework?{framework}:{})})),bytes=Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:value.contentType})),a=document.createElement('a');a.href=url;a.download=value.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice(`已导出 ${value.count} 条合规事项数据（JSON）；文书生成由 docs 插件处理。`)})
    const fieldRow=(key,[name,tip],value,onChange)=>h('label',{key,style:{display:'grid',gap:4,marginBottom:10}},h('span',null,name,COMPLIANCE_METHOD_FIELDS[framework||wizard?.framework]?.required.includes(key)?' *':''),h('textarea',{'aria-label':name,rows:2,value:value||'',onChange,style:{...control,width:'100%',boxSizing:'border-box'}}),h('small',{style:{color:color.muted}},'法源：'+tip,(value||'').includes('[TO VERIFY]')?' · ⚑ TO VERIFY 待核':''))
    return h('section',{'data-compliance-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'合规事项（PIPL / GDPR / EU AI Act / NIS2）'),h('div',{className:'nonlit-actions'},button('导出事项数据',download,busy),wizard&&!wizard.hidden?null:button(wizard?'继续未完成的新建向导':'新建合规事项',()=>{if(wizard){setWizard({...wizard,hidden:false});return}setEditing(null);setWizard({framework:'pipl-cross-border-triage',title:'',createdBy:'',step:0,facts:{},draft:{}})},busy,{style:primaryControl}))),
      h('p',{className:'nonlit-muted'},'按原方法 SKILL 资产逐步问事实；每字段带法源引用，[TO VERIFY] 待核不闭合结论。不自动外发、不自动下结论；文书由 docs 生成。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      wizard&&!wizard.hidden?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveWizard()}},
        h('div',{className:'nonlit-fields'},h('label',null,'方法',h('select',{'aria-label':'合规方法',value:wizard.framework,onChange:e=>setWizard({...wizard,framework:e.target.value,step:0,facts:{},draft:{}})},Object.entries(COMPLIANCE_METHOD_FIELDS).map(([key,spec])=>h('option',{key,value:key},complianceGroupOf(key)+' · '+spec.label)))),h('label',null,'事项标题',h('input',{'aria-label':'事项标题',required:true,value:wizard.title,onChange:e=>setWizard({...wizard,title:e.target.value})})),h('label',null,'经办人',h('input',{'aria-label':'经办人',value:wizard.createdBy,onChange:e=>setWizard({...wizard,createdBy:e.target.value})}))),
        wizardStep&&h('div',{style:{border:'1px solid var(--ds-border)',padding:14,margin:'14px 0'}},h('p',{className:'nonlit-muted'},`向导第 ${wizard.step+1}/${wizardFields.length} 步：${wizard.step<COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length?'事实':'判断草稿'}字段；留空保留为缺口，不闭合结论。`),
          fieldRow(wizardStep[0],wizardStep,(wizard.step<COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length?wizard.facts:wizard.draft)[wizardStep[0]],e=>{const bucket=wizard.step<COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length?'facts':'draft';setWizard({...wizard,[bucket]:{...wizard[bucket],[wizardStep[0]]:e.target.value}})}),
          h('div',{className:'nonlit-actions'},button('上一步',()=>setWizard({...wizard,step:Math.max(0,wizard.step-1)}),busy||wizard.step===0),wizard.step<wizardFields.length-1?button('下一步',()=>setWizard({...wizard,step:wizard.step+1}),busy):null)),
        h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存合规事项'),button('暂存并返回',()=>setWizard({...wizard,hidden:true}),busy),button('放弃向导',()=>{setWizard(null);setNotice('向导已放弃，未建立事项。')},busy))):
      editing?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveEdit()}},h('h3',null,'编辑：'+editing.title),
        [...COMPLIANCE_METHOD_FIELDS[editing.framework].facts,...COMPLIANCE_METHOD_FIELDS[editing.framework].draft].map(pair=>{const isFact=COMPLIANCE_METHOD_FIELDS[editing.framework].facts.some(f=>f[0]===pair[0]);return fieldRow(pair[0],pair,(isFact?editing.facts:editing.draft)[pair[0]],e=>{if(isFact)setEditing({...editing,facts:{...editing.facts,[pair[0]]:e.target.value}});else setEditing({...editing,draft:{...editing.draft,[pair[0]]:e.target.value}})})}),
        h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存修改（版本核对）'),button('取消编辑',()=>setEditing(null),busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},button('返回事项列表',()=>{setSelected(null);setConfirmSend(null)},busy),button('编辑事项',()=>setEditing({...selected,facts:{...selected.facts},draft:{...selected.draft},decision:{...selected.decision}}),busy)),h('h3',null,selected.title),h('p',{className:'nonlit-muted'},`${complianceGroupOf(selected.framework)} · ${COMPLIANCE_METHOD_FIELDS[selected.framework]?.label||selected.framework} · 版本 r${selected.revision} · ${selected.createdBy||'经办人未登记'}`),
        selected.computed?.breachDeadline&&h('p',null,`72h 时钟：自知悉 ${selected.computed.breachDeadline.awareness} → 期限 ${selected.computed.breachDeadline.deadline}（${selected.computed.breachDeadline.basis}）`),
        selected.computed?.monthDeadline&&h('p',null,`一个月期限：${selected.computed.monthDeadline.deadline}（${selected.computed.monthDeadline.basis}）`,selected.computed.extensionDeadline?`；最迟延长至 ${selected.computed.extensionDeadline.deadline}`:''),
        selected.gaps.length?h('div',{role:'note','aria-label':'缺口卡',style:{border:'1px solid var(--ds-danger)',padding:12,margin:'12px 0'}},h('strong',null,'缺口（不闭合结论）：'),h('p',null,selected.gaps.join('、')+' 未核实；补齐事实前不给结论、不启动时钟。')):h('p',{className:'nonlit-muted'},'关键事实已齐。'),
        selected.toVerify&&h('p',{role:'note',style:{color:color.danger}},'⚑ 存在 [TO VERIFY] 待核项：不能标记已决定/已外发。'),
        [...COMPLIANCE_METHOD_FIELDS[selected.framework].facts,...COMPLIANCE_METHOD_FIELDS[selected.framework].draft].map(pair=>{const isFact=COMPLIANCE_METHOD_FIELDS[selected.framework].facts.some(f=>f[0]===pair[0]);const value=(isFact?selected.facts:selected.draft)[pair[0]];return h('div',{key:pair[0],style:{padding:'8px 0',borderBottom:'1px solid var(--ds-border)'}},h('strong',null,pair[1]+'：'),h('span',{style:{whiteSpace:'pre-wrap'}},value||'（留空——'+(selected.gaps.includes(pair[0])?'缺口':'未登记')+'）'),h('small',{style:{display:'block',color:color.muted}},'法源：'+pair[1].match(/（([^）]+)）|（(.+)）$/)?.slice(1).filter(Boolean).join('')||'见方法卡'),value&&value.includes('[TO VERIFY]')&&h('span',{style:{color:color.danger}},' ⚑ TO VERIFY'))}),
        h('p',{className:'nonlit-muted'},'人工核销：'),h('div',{className:'nonlit-actions'},
          button(selected.decision?.state==='decided'?'已决定（r'+selected.revision+'）':'标记已决定',()=>mark('decided'),busy||selected.toVerify),
          selected.decision?.state==='sent'?h('span',null,'已登记人工外发；draft≠已通知≠已阅，回执以邮件任务为准。'):button('标记已外发',()=>setConfirmSend(true),busy||selected.toVerify),
          selected.decision?.note&&h('span',{className:'nonlit-muted'},'备注：'+selected.decision.note)),
        confirmSend&&h('div',{role:'dialog','aria-label':'确认已外发',style:{border:'1px solid var(--ds-accent)',padding:12,marginTop:10}},h('p',null,'确认该事项的人工外发已完成？发送沿现邮件确认/队列行为，系统不代发。'),h('div',{className:'nonlit-actions'},button('确认登记已外发',()=>mark('sent'),busy,{style:primaryControl}),button('取消',()=>setConfirmSend(null),busy))),
        selected.decision?.state==='decided'&&!['sent'].includes(selected.decision.state)&&h('p',{className:'nonlit-muted'},'已决定事项尚未外发；外发需另行人工确认。')):
      h('div',null,h('div',{className:'nonlit-actions'},h('select',{'aria-label':'按框架筛选合规事项',value:framework,onChange:e=>setFramework(e.target.value),style:control},h('option',{value:''},'全部框架'),groups.map(g=>h('option',{key:g,value:g},g)))),
        rows.length?h('table',{'aria-label':'合规事项表',style:{width:'100%',borderCollapse:'collapse',marginTop:12}},h('thead',null,h('tr',null,['事项 / 方法','框架 / 版本','缺口与待核','人工决定'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'nonlit-muted'},COMPLIANCE_METHOD_FIELDS[row.framework]?.label||row.framework)),h('td',{style:leadCell},complianceGroupOf(row.framework),h('div',{className:'nonlit-muted'},'r'+row.revision)),h('td',{style:leadCell},row.gaps.length?'缺口：'+row.gaps.join('、'):'关键事实已齐',row.toVerify&&h('div',{style:{color:color.danger}},'⚑ TO VERIFY')),h('td',{style:leadCell},({decided:'已决定',sent:'已登记外发'})[row.decision?.state]||'未核销'))))):h('p',{className:'nonlit-muted'},'当前范围还没有合规事项，点击“新建合规事项”按方法逐步登记。')))
  }
  // ── P02-W14 非诉项目方法族五个子面板（交割后整合/调查/扩张/DSAR/披露清单）──
  // 全部调 W14 各 service 的 HTTP 面；服务端管业务规则（稳定 ID/CAS/状态机/导出守卫），面板只收集与呈现。
  function PostClosingPanel({ projectId, caseId }) {
    const [deals,setDeals]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[itemForm,setItemForm]=useState(null),[consentForm,setConsentForm]=useState(null),[contractForm,setContractForm]=useState(null),[uploadForm,setUploadForm]=useState(null),[candidates,setCandidates]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>setDeals((await api('/deals'+(caseId?'?caseId='+encodeURIComponent(caseId):''))).deals)
    const open=async id=>setSelected(await api('/deals/item?id='+encodeURIComponent(id)))
    useEffect(()=>{run(refresh)},[caseId])
    const saveDeal=()=>run(async()=>{const value=await api('/deals/save',{...form,caseId:caseId||'',closeDate:form.closeDate||''});setForm(null);await open(value.deal.id);await refresh();setNotice('交易主档已建立；Day1/30/90/180 建议计划日期由你显式登记，系统不做 Day1+N 暗改。')})
    const saveItem=()=>run(async()=>{await api('/deals/obligations',{dealId:selected.deal.id,description:itemForm.description,phase:itemForm.phase,owner:itemForm.owner,deadline:itemForm.deadline||'',deadlineBasis:itemForm.deadlineBasis,plannedOn:itemForm.plannedOn||'',status:itemForm.status||'not_started'});setItemForm(null);await open(selected.deal.id);setNotice('交割后事项已登记：硬期限与建议计划分开保存。')})
    const saveConsent=()=>run(async()=>{await api('/deals/consents',{dealId:selected.deal.id,counterparty:consentForm.counterparty,contractType:consentForm.contractType||'',required:consentForm.required,paDeadline:consentForm.paDeadline||'',notes:consentForm.notes||''});setConsentForm(null);await open(selected.deal.id);setNotice('同意行已登记：Required Consent 带 PA 硬日期，Desired 无硬期限。')})
    const saveContract=()=>run(async()=>{const value=await api('/deals/contracts',{dealId:selected.deal.id,name:contractForm.name,counterparty:contractForm.counterparty||'',contractType:contractForm.contractType||'',annualValueCents:contractForm.annualValue===''?null:centsOf(contractForm.annualValue),assignmentMechanism:contractForm.assignmentMechanism,mechanismNote:contractForm.mechanismNote||'',requiredConsent:contractForm.requiredConsent===true,documentId:contractForm.documentId||'',notes:contractForm.notes||''});setContractForm(null);await open(selected.deal.id);setNotice(value.merged?'同键合同已合并到既有行（merged，不重复插行），总数可复算。':'合同行已登记；silent 机制待核适用法，缺原文标 not_reviewed。')})
    const runUpload=()=>run(async()=>{const updates=uploadForm.text.split('\n').map(row=>row.trim()).filter(Boolean).map(row=>{const [name,counterparty,status]=row.split('|').map(v=>(v||'').trim());return {name,counterparty,status:status||''}});const value=await api('/deals/post-closing/update',{dealId:selected.deal.id,updates});setCandidates(value);setNotice('候选未落库；相似名称行须回稳定 ID 消歧后逐条确认。')})
    const confirmCandidate=candidate=>run(async()=>{const value=await api('/deals/post-closing/confirm',{dealId:selected.deal.id,confirmations:[{ref:candidate.ref,matchId:candidate.matchId,matchKind:candidate.matchKind,expectedRevision:candidate.expectedRevision,status:candidate.status||'in_progress'}]});const result=value.results[0];if(result.applied){setCandidates(current=>({...current,candidates:current.candidates.filter(row=>row!==candidate)}));await open(selected.deal.id);setNotice('候选已按稳定 ID + 版本核对落库。')}else setError(result.message||'该候选未落库')})
    const download=()=>run(async()=>{const value=await api('/deals/export?dealId='+encodeURIComponent(selected.deal.id)),bytes=Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:value.contentType})),a=document.createElement('a');a.href=url;a.download=value.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('CSV 已按现 csv_export_guard + RFC4180 转义导出（合同名=HYPERLINK 与带逗号换行以文本打开，金额整数分）。')})
    const tierNames={1:'Tier 1 · Required Consents（硬日期）',2:'Tier 2 · Material（须同意）',3:'Tier 3 · CoC 触发⚠️',4:'Tier 4 · 自动转让',0:'未审/not_reviewed'}
    return h('section',{'data-post-closing-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'交割后整合（义务 / 同意 / 转让）'),h('div',{className:'nonlit-actions'},button('刷新交易',()=>run(refresh),busy),button('新建交易主档',()=>{setForm({title:'',target:'',closeDate:'',dealLead:'',outsideCounsel:'',requiredConsentsDeadline:'',repSurvivalExpires:'',escrowRelease:'',notes:''});setSelected(null)},busy,{style:primaryControl}))),
      h('p',{className:'nonlit-muted'},'Required Consent 硬日期与 Desired 建议分开；Day1/30/90/180 为可编辑建议计划（无自动 +N）；上传更新只提候选逐条确认；CSV/XLSX 导出走现 csv_export_guard。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveDeal()}},h('h3',null,'新建交易主档'),h('div',{className:'nonlit-fields'},h('label',null,'交易名称',h('input',{'aria-label':'交易名称',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})})),h('label',null,'目标公司',h('input',{'aria-label':'目标公司',value:form.target,onChange:e=>setForm({...form,target:e.target.value})})),h('label',null,'交割日',h('input',{'aria-label':'交割日',type:'date',value:form.closeDate,onChange:e=>setForm({...form,closeDate:e.target.value})})),h('label',null,'Required Consents 硬期限',h('input',{'aria-label':'Required Consents 硬期限',type:'date',value:form.requiredConsentsDeadline,onChange:e=>setForm({...form,requiredConsentsDeadline:e.target.value})}))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存交易主档'),button('取消',()=>setForm(null),busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},button('返回交易列表',()=>{setSelected(null);setCandidates(null)},busy),h('strong',null,selected.deal.title+' · '+(selected.deal.target||'目标未登记')+' · 交割 '+(selected.deal.close_date||'未登记')),button('导出 CSV（守卫转义）',download,busy)),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'工作计划与购约义务'),button('登记事项',()=>setItemForm({description:'',phase:'day_1',owner:'',deadline:'',deadlineBasis:'best-practice',plannedOn:'',status:'not_started'}),busy)),
        h('table',{'aria-label':'交割后事项表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['事项','阶段','硬期限 / 依据','建议计划','状态'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.items.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.description),h('div',{className:'nonlit-muted'},row.source||'来源未登记')),h('td',{style:leadCell},row.phase),h('td',{style:leadCell},row.deadline||'无硬期限',h('div',{className:'nonlit-muted'},row.deadline_basis),row.depends_on&&h('div',{className:'nonlit-muted'},'依赖 '+row.depends_on)),h('td',{style:leadCell},row.planned_on||'未填（不暗改）'),h('td',{style:leadCell},row.status,row.blocker&&h('div',{style:{color:color.danger}},'阻塞：'+row.blocker)))))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'同意跟踪'),button('登记同意',()=>setConsentForm({counterparty:'',contractType:'',required:true,paDeadline:'',notes:''}),busy)),
        h('table',{'aria-label':'同意跟踪表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['相对方','Required / Desired','PA 硬日期','状态'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.consents.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},row.counterparty),h('td',{style:leadCell},row.required?'Required（PA schedule）':'Desired（无 PA 期限）'),h('td',{style:leadCell},row.pa_deadline||'—'),h('td',{style:leadCell},row.status))))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'合同转让分层'),button('登记合同',()=>setContractForm({name:'',counterparty:'',contractType:'',annualValue:'',assignmentMechanism:'not_reviewed',mechanismNote:'',requiredConsent:false,documentId:'',notes:''}),busy)),
        h('table',{'aria-label':'合同转让分层表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['合同 / 相对方','层级','转让机制（待核旗）','状态'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.contracts.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.name),h('div',{className:'nonlit-muted'},row.counterparty)),h('td',{style:leadCell},tierNames[row.tier]||('Tier '+row.tier)),h('td',{style:leadCell},row.assignment_mechanism,row.basis_pending&&h('span',{style:{color:color.danger}},' ⚑待核'),row.annual_value_cents!==null&&h('div',{className:'nonlit-muted'},'年值 '+money(row.annual_value_cents)+'元（整数分）')),h('td',{style:leadCell},row.status,row.coc_triggered&&h('div',{style:{color:color.danger}},'CoC 可能已触发：立即联系相对方')))))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'上传状态更新'),button('粘贴更新行',()=>setUploadForm({text:''}),busy)),
        uploadForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();runUpload()}},h('p',{className:'nonlit-muted'},'每行一条：名称|相对方|新状态。按稳定 ID 精确匹配；相似名称返回待消歧候选。'),h('textarea',{'aria-label':'上传更新行',rows:4,required:true,value:uploadForm.text,onChange:e=>setUploadForm({text:e.target.value})}),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'生成候选（不落库)'),button('取消',()=>{setUploadForm(null);setCandidates(null)},busy))):null,
        candidates&&h('div',{style:{border:'1px solid var(--ds-border)',padding:14,marginTop:12}},h('h4',null,'更新候选（逐条确认）'),candidates.candidates.map((candidate,index)=>h('div',{key:index,style:{padding:'8px 0',borderBottom:'1px solid var(--ds-border)'}},h('strong',null,candidate.ref+'：'+candidate.status),' ',candidate.matchId&&h('span',{className:'nonlit-muted'},'稳定 ID '+candidate.matchId),candidate.status!=='matched'&&h('p',{className:'nonlit-muted'},candidate.reason),candidate.suggestions&&h('p',{className:'nonlit-muted'},'相近：'+candidate.suggestions.map(row=>row.id+' '+row.label).join('；')),candidate.status==='matched'&&button('确认落库',()=>confirmCandidate({...candidate,expectedRevision:1}),busy,{style:primaryControl})),candidate.status==='matched'&&h('div',{className:'nonlit-actions',style:{marginTop:6}},[...selected.items,...selected.consents,...selected.contracts].filter(row=>row.id===candidate.matchId).map(row=>button('确认 '+row.id+'（r'+row.revision+'）',()=>confirmCandidate({...candidate,expectedRevision:row.revision}),busy,{style:primaryControl})))),
          h('p',{className:'nonlit-muted'},'应用 '+candidates.applied+' 条；总数以明细可复算。'))):
      h('div',null,deals.length?h('table',{'aria-label':'交易主档表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['交易 / 目标','交割日','Required 硬期限'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,deals.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'nonlit-muted'},row.target)),h('td',{style:leadCell},row.close_date||'未登记'),h('td',{style:leadCell},row.required_consents_deadline||'未登记'))))):h('p',{className:'nonlit-muted'},'本项目还没有交易主档；新建后按原 tracker 方法分层登记义务/同意/合同。')))
  }
  function DisclosureSchedulePanel({ projectId, caseId }) {
    const [deals,setDeals]=useState([]),[dealId,setDealId]=useState(''),[schedule,setSchedule]=useState(null),[prongForm,setProngForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{run(async()=>setDeals((await api('/deals'+(caseId?'?caseId='+encodeURIComponent(caseId):''))).deals))},[caseId])
    const load=()=>run(async()=>setSchedule((await api('/deals/schedule?dealId='+encodeURIComponent(dealId))).schedule))
    const download=()=>run(async()=>{const value=await api('/deals/schedule?dealId='+encodeURIComponent(dealId)+'&format=csv'),bytes=Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:value.contentType})),a=document.createElement('a');a.href=url;a.download=value.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('外发 schedule CSV 已按现 csv_export_guard 转义。')})
    const saveProng=()=>run(async()=>{await api('/deals/prongs',{dealId,contractId:prongForm.contractId,prong:prongForm.prong,verdict:prongForm.verdict,reason:prongForm.reason||'',evidence:prongForm.evidence||'',readState:prongForm.readState});setProngForm(null);await load();setNotice('prong 判定已登记；未读/口头/side letter 保 unknown 待核。')})
    return h('section',{'data-disclosure-schedule-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('h2',null,'重大合同披露清单（逐 prong）'),h('p',{className:'nonlit-muted'},'按 PA Material Contract 定义逐 prong 机械判定 yes/no/unknown + 触发理由 + 证据；外发 schedule 与内部 consent overlay 分成品同源同版本；清单不是第二合同库。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      h('div',{className:'nonlit-actions'},h('select',{'aria-label':'选择交易',value:dealId,onChange:e=>{setDealId(e.target.value);setSchedule(null)}},h('option',{value:''},'选择交易'),deals.map(row=>h('option',{key:row.id,value:row.id},row.title))),button('生成清单预览',load,busy||!dealId,{style:primaryControl})),
      schedule?h('div',null,
        h('p',{className:'nonlit-muted'},'版本 '+schedule.scheduleVersion+' · 合同 '+schedule.counts.contracts+' 条 · 未审 '+schedule.counts.notReviewed+' 条'+(schedule.caveat?' · '+schedule.caveat:'')),
        h('h3',null,'外发 schedule（无内部 consent 评估）'),
        h('table',{'aria-label':'外发披露清单表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['清单编号','合同 / 相对方','命中 prong','unknown prong','交叉引用','来源行'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,schedule.external.rows.map(row=>h('tr',{key:row.scheduleNumber},h('td',{style:leadCell},row.scheduleNumber),h('td',{style:leadCell},h('strong',null,row.contractName),h('div',{className:'nonlit-muted'},row.counterparty)),h('td',{style:leadCell},row.prongsMet.join('；')||'—'),h('td',{style:leadCell},row.prongsUnknown.length?h('span',{style:{color:color.danger}},row.prongsUnknown.join('；')):'—'),h('td',{style:leadCell},row.crossRefs||'—'),h('td',{style:leadCell},row.documentId||row.sourceRow||'—'))))),
        h('div',{className:'nonlit-actions',style:{marginTop:10}},button('下载外发 CSV',download,busy),h('pre',{'aria-label':'外发CSV预览',style:{whiteSpace:'pre-wrap',font:'inherit',border:'1px solid var(--ds-border)',padding:10,maxHeight:160,overflow:'auto',flex:1}},schedule.external.csv)),
        h('h3',{style:{marginTop:16}},'内部 consent overlay（不外发）'),
        h('table',{'aria-label':'内部同意表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['相对方','Required','硬日期','状态','负责人'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,schedule.internal.consentOverlay.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},row.counterparty),h('td',{style:leadCell},row.required?'是':'否'),h('td',{style:leadCell},row.paDeadline||'—'),h('td',{style:leadCell},row.status),h('td',{style:leadCell},row.assignedTo||'—'))))),
        h('h3',{style:{marginTop:16}},'逐 prong 判定'),h('div',{className:'nonlit-actions'},button('登记 prong 判定',()=>setProngForm({contractId:schedule.external.rows[0]?.documentId||'',prong:'',verdict:'unknown',reason:'',evidence:'',readState:'unread'}),busy)),
        prongForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveProng()}},h('div',{className:'nonlit-fields'},h('label',null,'合同稳定 ID',h('input',{'aria-label':'合同稳定 ID',required:true,value:prongForm.contractId,onChange:e=>setProngForm({...prongForm,contractId:e.target.value})})),h('label',null,'prong（PA 定义分支名）',h('input',{'aria-label':'prong',required:true,value:prongForm.prong,onChange:e=>setProngForm({...prongForm,prong:e.target.value})})),h('label',null,'判定',h('select',{'aria-label':'判定',value:prongForm.verdict,onChange:e=>setProngForm({...prongForm,verdict:e.target.value})},h('option',{value:'yes'},'yes'),h('option',{value:'no'},'no'),h('option',{value:'unknown'},'unknown（保待核）'))),h('label',null,'读取状态',h('select',{'aria-label':'读取状态',value:prongForm.readState,onChange:e=>setProngForm({...prongForm,readState:e.target.value})},h('option',{value:'read'},'已读原文'),h('option',{value:'unread'},'未读'),h('option',{value:'oral'},'口头约定'),h('option',{value:'side-letter'},'side letter'))),h('label',null,'触发理由',h('input',{'aria-label':'触发理由',value:prongForm.reason,onChange:e=>setProngForm({...prongForm,reason:e.target.value})})),h('label',null,'证据（来源行）',h('input',{'aria-label':'证据',value:prongForm.evidence,onChange:e=>setProngForm({...prongForm,evidence:e.target.value})}))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存 prong 判定'),button('取消',()=>setProngForm(null),busy))):null,
        h('table',{'aria-label':'prong判定表',style:{width:'100%',borderCollapse:'collapse',marginTop:12}},h('thead',null,h('tr',null,['合同 ID','prong','判定','待核','理由 / 证据'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,schedule.internal.consentEvaluation.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},row.name),h('td',{style:leadCell},row.mechanism,row.basisPending&&h('span',{style:{color:color.danger}},' ⚑'),h('div',{className:'nonlit-muted'},row.legalBasis||'适用法待查')),h('td',{style:leadCell},'tier '+row.tier),h('td',{style:leadCell},row.cocTriggered?'CoC⚠️':'—'),h('td',{style:leadCell},row.mechanismNote||'—')))))):h('p',{className:'nonlit-muted'},dealId?'点击「生成清单预览」按现行 PA 定义出内外两版。':'先选择交易主档。'))
  }
  function InvestigationPanel({ projectId, caseId }) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[batchForm,setBatchForm]=useState(null),[entryForm,setEntryForm]=useState(null),[keywords,setKeywords]=useState(''),[scan,setScan]=useState(null),[memo,setMemo]=useState(null),[audience,setAudience]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>setRows((await api('/investigations')).investigations||[])
    const open=async id=>{const value=await api('/investigations/item?id='+encodeURIComponent(id));setSelected(value);setScan(null);setMemo(null);setAudience(null);setBatchForm(null);setEntryForm(null)}
    useEffect(()=>{run(refresh)},[])
    const stateNames={unread:'未读',readable:'可读',failed:'无法读（不计已审）',surfaced:'已浮出', 'reviewed-no-significance':'已读·无显著项'}
    const saveMatter=()=>run(async()=>{const value=await api('/investigations',{matterName:form.matterName,allegation:form.allegation,complainant:form.complainant||'',respondent:form.respondent||'',investigationType:form.investigationType||'',attorneyDirected:form.attorneyDirected,jurisdiction:form.jurisdiction||'',caseId:caseId||''});setForm(null);await open(value.investigation.id);await refresh();setNotice('调查事项已建立；特权状态一律待核（标记不创造特权）。')})
    const saveBatch=()=>run(async()=>{const documents=batchForm.text.split('\n').map(row=>row.trim()).filter(Boolean).map(row=>{const [name,state,...rest]=row.split('|');return {name:(name||'').trim(),state:(state||'readable').trim(),text:rest.join('|')}});const value=await api('/investigations/documents/batch',{investigationId:selected.investigation.id,documents});setSelected(value);setBatchForm(null);setNotice('批次已逐件登记：无法读（failed）不计已审分母。')})
    const runScan=()=>run(async()=>{const value=await api('/investigations/keywords/scan',{investigationId:selected.investigation.id,keywords:keywords.split(/[，,]/).map(row=>row.trim()).filter(Boolean)});setScan(value);setNotice('关键词只产候选（每条带文档 ID）；surfaced 由你逐条确认。')})
    const markState=(documentId,state)=>run(async()=>{const row=selected.coverage.rows.find(item=>item.id===documentId);setSelected(await api('/investigations/documents/state',{id:documentId,expectedRevision:row.revision,state}));setNotice('已更新 '+documentId+' → '+state)})
    const saveEntry=()=>run(async()=>{await api('/investigations/entries',{investigationId:selected.investigation.id,entryType:entryForm.entryType,summary:entryForm.summary,sourceId:entryForm.sourceId||'',sourceRevision:entryForm.sourceRevision||'',source:entryForm.source||'',sourceType:entryForm.sourceType||'',issues:entryForm.issues.split(/[，,]/).map(row=>row.trim()).filter(Boolean),significance:entryForm.significance,quote:entryForm.quote||'',contradictsEntry:entryForm.contradictsEntry||'',pullCriterion:entryForm.pullCriterion||''});setEntryForm(null);const value=await api('/investigations/item?id='+encodeURIComponent(selected.investigation.id));setSelected(value);setNotice('日志已追加；矛盾用 contradicts_entry 并列，不抹平。')})
    const makeMemo=()=>run(async()=>setMemo(await api('/investigations/memo',{investigationId:selected.investigation.id,basedOnRevision:memo?.memo.basedOnRevision||0})))
    const makeAudience=(value)=>run(async()=>{const result=await api('/investigations/audience',{investigationId:selected.investigation.id,audience:value});setAudience(result);setNotice(value==='hr'?'HR 版已隐藏内部 entry ID 与法律印象；可逆 manifest 已随产物保存。':value==='leadership'?'管理层版只含治理视角。':'外部律师版带完整源链。')})
    return h('section',{'data-investigation-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'内部调查（五模式）'),button('新建调查',()=>setForm({matterName:'',allegation:'',complainant:'',respondent:'',investigationType:'HR',attorneyDirected:'unknown',jurisdiction:''}),busy,{style:primaryControl})),
      h('p',{className:'nonlit-muted'},'每批文档逐件登记（无法读不计已审）；关键词仅候选；memo 按问题归纳、矛盾并列；HR/管理层/外部律师三档信息范围；特权一律待核。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveMatter()}},h('div',{className:'nonlit-fields'},h('label',null,'事项名',h('input',{'aria-label':'调查事项名',required:true,value:form.matterName,onChange:e=>setForm({...form,matterName:e.target.value})})),h('label',null,'指控（plain terms）',h('input',{'aria-label':'指控',required:true,value:form.allegation,onChange:e=>setForm({...form,allegation:e.target.value})})),h('label',null,'律师主导（记录事实）',h('select',{'aria-label':'律师主导',value:form.attorneyDirected,onChange:e=>setForm({...form,attorneyDirected:e.target.value})},h('option',{value:'yes'},'yes'),h('option',{value:'no'},'no（privilege 风险先行旗）'),h('option',{value:'unknown'},'unknown'))),h('label',null,'法域',h('input',{'aria-label':'法域',value:form.jurisdiction,onChange:e=>setForm({...form,jurisdiction:e.target.value})}))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'建立调查'),button('取消',()=>setForm(null),busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},button('返回调查列表',()=>setSelected(null),busy),h('strong',null,selected.investigation.matter_name),h('span',{className:'nonlit-muted'},' · 法域 '+selected.investigation.jurisdiction+' · 特权 '+selected.investigation.privilege_status)),
        h('div',{className:'nonlit-actions',style:{marginTop:14}},h('h3',null,'材料覆盖'),button('批次登记',()=>setBatchForm({text:''}),busy)),
        h('p',{className:'nonlit-muted'},`总 ${selected.coverage.total} · 已读分母 ${selected.coverage.readable+selected.coverage.surfaced+selected.coverage.reviewedNoSignificance}（可读 ${selected.coverage.readable} / 浮出 ${selected.coverage.surfaced} / 无显著 ${selected.coverage.reviewedNoSignificance}） · 无法读 ${selected.coverage.failed}（不计已审）`),
        batchForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveBatch()}},h('p',{className:'nonlit-muted'},'每行一条：名称|状态(readable/failed)|全文文本（可空但 failed 外须有来源）。'),h('textarea',{'aria-label':'批次登记行',rows:4,required:true,value:batchForm.text,onChange:e=>setBatchForm({text:e.target.value})}),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'逐件落账'),button('取消',()=>setBatchForm(null),busy))):null,
        h('table',{'aria-label':'逐件覆盖表',style:{width:'100%',borderCollapse:'collapse',marginTop:10}},h('thead',null,h('tr',null,['材料','状态','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.coverage.rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.name),h('div',{className:'nonlit-muted'},row.source_id||'无稳定 ID')),h('td',{style:leadCell},stateNames[row.state]||row.state),h('td',{style:leadCell},['readable','surfaced'].includes(row.state)?button('标无显著项',()=>markState(row.id,'reviewed-no-significance'),busy):row.state==='unread'?button('标可读',()=>markState(row.id,'readable'),busy):null))))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'关键词筛选（仅候选）'),h('input',{'aria-label':'关键词',placeholder:'逗号分隔',value:keywords,onChange:e=>setKeywords(e.target.value),style:control}),button('跑扫描',runScan,busy||!keywords.trim())),
        scan&&h('div',{style:{border:'1px solid var(--ds-border)',padding:12,marginTop:10}},h('p',{className:'nonlit-muted'},'命中 '+scan.hits.length+' 条 / 未命中已读 '+scan.missed.length+' 条；未命中≠无遗漏事实。'),scan.hits.map(hit=>h('div',{key:hit.documentId,style:{padding:'6px 0'}},h('strong',null,hit.name),h('span',{className:'nonlit-muted'},' · ID '+hit.documentId+' · 命中 '+hit.matched.join('、')),hit.state!=='surfaced'&&button('确认为浮出',()=>markState(hit.documentId,'surfaced'),busy)))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'调查日志'),button('追加条目',()=>setEntryForm({entryType:'document',summary:'',sourceId:'',sourceRevision:'',source:'',sourceType:'',issues:'',significance:'medium',quote:'',contradictsEntry:'',pullCriterion:''}),busy)),
        entryForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveEntry()}},h('div',{className:'nonlit-fields'},h('label',null,'条目类型',h('select',{'aria-label':'条目类型',value:entryForm.entryType,onChange:e=>setEntryForm({...entryForm,entryType:e.target.value})},h('option',{value:'interview'},'访谈'),h('option',{value:'document'},'材料'),h('option',{value:'attorney-note'},'律师判断'),h('option',{value:'gap'},'缺口'))),h('label',null,'稳定材料 ID（材料类必填）',h('input',{'aria-label':'稳定材料 ID',value:entryForm.sourceId,onChange:e=>setEntryForm({...entryForm,sourceId:e.target.value})})),h('label',null,'材料版本',h('input',{'aria-label':'材料版本',value:entryForm.sourceRevision,onChange:e=>setEntryForm({...entryForm,sourceRevision:e.target.value})})),h('label',null,'矛盾条目 ID',h('input',{'aria-label':'矛盾条目',value:entryForm.contradictsEntry,onChange:e=>setEntryForm({...entryForm,contradictsEntry:e.target.value})})),h('label',null,'显著度',h('select',{'aria-label':'显著度',value:entryForm.significance,onChange:e=>setEntryForm({...entryForm,significance:e.target.value})},h('option',{value:'high'},'high'),h('option',{value:'medium'},'medium'),h('option',{value:'background'},'background')))),h('label',null,'增量摘要（2–5 句）',h('textarea',{'aria-label':'增量摘要',required:true,rows:3,value:entryForm.summary,onChange:e=>setEntryForm({...entryForm,summary:e.target.value})})),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'落账'),button('取消',()=>setEntryForm(null),busy))):null,
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'备忘与摘要'),button(memo?'增量重出 memo':'生成 memo',makeMemo,busy),['hr','leadership','outside-counsel'].map(value=>button(value==='hr'?'HR 版':value==='leadership'?'管理层版':'外部律师版',()=>makeAudience(value),busy,{key:value}))),
        memo&&h('div',{style:{border:'1px solid var(--ds-border)',padding:12,marginTop:10}},h('p',{className:'nonlit-muted'},memo.memo.caveat),memo.changedSections.newOrRevisedEntries.length?h('p',null,'自上版 r'+(memo.memo.basedOnRevision-memo.changedSections.newOrRevisedEntries.length)+' 修订条目：'+memo.changedSections.affectedSections.join('、')):h('p',{className:'nonlit-muted'},'无新增/修订条目。'),memo.memo.sections.map(section=>h('div',{key:section.issue,style:{padding:'8px 0',borderTop:'1px solid var(--ds-border)'}},h('strong',null,'问题：'+section.issue),section.evidence.map(row=>h('p',{key:'e'+row.entryId},'证据 ['+row.entryId+']：'+row.summary)),section.statements.map(row=>h('p',{key:'s'+row.entryId},'陈述 ['+row.entryId+']：'+row.summary)),section.conflicts.map(row=>h('p',{key:'c'+row.entryId,style:{color:color.danger}},'矛盾并列 ['+row.entryId+' ↔ '+row.contradicts+']：'+row.sideA+' ‖ '+(row.sideB||'—')+'（'+row.note+'）')),h('p',{className:'nonlit-muted'},'律师分析以 attorney-note 条目保存；司法认定单独列示。'))),h('p',{className:'nonlit-muted'},'结论标准：'+memo.memo.conclusions.standard)),
        audience&&h('div',{style:{border:'1px solid var(--ds-accent)',padding:12,marginTop:10}},h('strong',null,audience.header),h('pre',{style:{whiteSpace:'pre-wrap',font:'inherit'}},JSON.stringify(audience.body,null,1)),h('p',{className:'nonlit-muted'},audience.excluded+(audience.entryIdsHidden?' · 内部 entry ID 已隐藏；manifest '+audience.manifest.length+' 条可逆映射已保存':' · 完整源链')))):
      rows.length?h('table',{'aria-label':'调查列表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['事项','指控','法域'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.matter_name,()=>run(()=>open(row.id)),busy)),h('td',{style:leadCell},row.allegation),h('td',{style:leadCell},row.jurisdiction||'—'))))):h('p',{className:'nonlit-muted'},'本项目还没有调查事项。'))
  }
  function ExpansionPanel({ projectId }) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[itemForm,setItemForm]=useState(null),[briefingForm,setBriefingForm]=useState(null),[replyForm,setReplyForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>setRows((await api('/nonlit/expansions?project_id='+encodeURIComponent(projectId))).expansions)
    const open=async id=>setSelected(await api('/nonlit/expansions/item?id='+encodeURIComponent(id)))
    useEffect(()=>{run(refresh)},[projectId])
    const savePlan=()=>run(async()=>{const value=await api('/nonlit/expansions/save',{project_id:projectId,country:form.country,roles:form.roles||'',headcount_12mo:Number(form.headcount||0),first_hire_target:form.firstHireTarget||'',structure:form.structure||'undecided',pe_risk_flagged:form.peRisk===true,outside_counsel:form.outsideCounsel||'',notes:form.notes||''});setForm(null);await open(value.id);await refresh();setNotice('扩张计划已建；EOR/实体只存因素与问题，不做决定，不算 break-even。')})
    const saveItem=()=>run(async()=>{const value=itemForm.id?await api('/nonlit/expansions/items/save',{id:itemForm.id,expectedRevision:itemForm.revision,item:itemForm.item,owner:itemForm.owner,due:itemForm.due||'',depends_on:itemForm.dependsOn||'',notes:itemForm.notes||'',status:itemForm.status}):await api('/nonlit/expansions/items/add',{expansion_id:selected.id,category:itemForm.category||'',item:itemForm.item,owner:itemForm.owner||'',due:itemForm.due||'',depends_on:itemForm.dependsOn||'',notes:itemForm.notes||''});setSelected(value);setItemForm(null);setNotice(value===undefined||itemForm.id?'事项已按稳定 ID 更新（未按相似名称命中）。':'事项已登记（一事一 owner）。')})
    const saveBriefing=()=>run(async()=>{const questions=briefingForm.text.split('\n').map(row=>row.trim()).filter(Boolean);await api('/nonlit/expansions/briefing/save',{id:selected.id,expectedRevision:selected.revision,questions});await open(selected.id);setBriefingForm(null);setNotice('简报已保存（'+questions.length+' 问）；发送仍由律师控制。')})
    const saveReply=()=>run(async()=>{await api('/nonlit/expansions/items/reply',{id:replyForm.id,expectedRevision:replyForm.revision,reply:replyForm.reply,mark_done:replyForm.markDone===true});await open(selected.id);setReplyForm(null);setNotice('答复已核销；前置完成才解锁下游，未明示依赖不假关键路径。')})
    return h('section',{'data-expansion-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'跨国用工扩张'),button('新建扩张计划',()=>setForm({country:'',roles:'',headcount:'',firstHireTarget:'',structure:'undecided',peRisk:false,outsideCounsel:'',notes:''}),busy,{style:primaryControl})),
      h('p',{className:'nonlit-muted'},'country/roles/headcount/owner/due/depends_on 稳定 ID（依赖字段为具名补齐）；更新必须按稳定 ID；国家切换不覆盖旧项目记录。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();savePlan()}},h('div',{className:'nonlit-fields'},h('label',null,'国家',h('input',{'aria-label':'扩张国家',required:true,value:form.country,onChange:e=>setForm({...form,country:e.target.value})})),h('label',null,'岗位',h('input',{'aria-label':'岗位',value:form.roles,onChange:e=>setForm({...form,roles:e.target.value})})),h('label',null,'12 个月人数',h('input',{'aria-label':'12个月人数',type:'number',min:0,value:form.headcount,onChange:e=>setForm({...form,headcount:e.target.value})})),h('label',null,'首雇目标日',h('input',{'aria-label':'首雇目标日',type:'date',value:form.firstHireTarget,onChange:e=>setForm({...form,firstHireTarget:e.target.value})})),h('label',null,'结构（不代决定）',h('select',{'aria-label':'结构',value:form.structure,onChange:e=>setForm({...form,structure:e.target.value})},h('option',{value:'undecided'},'undecided'),h('option',{value:'EOR'},'EOR'),h('option',{value:'entity'},'entity')))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存扩张计划'),button('取消',()=>setForm(null),busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},button('返回扩张列表',()=>setSelected(null),busy),h('strong',null,selected.country+' · '+(selected.roles||'岗位未登记')+' · '+selected.headcount_12mo+' 人 · 首雇 '+(selected.first_hire_target||'未登记')),h('span',{className:'nonlit-muted'},' · 结构 '+selected.structure+'（因素与问题见简报）')),
        h('div',{className:'nonlit-actions',style:{marginTop:14}},h('h3',null,'本地律师简报（13 问）'),button('编辑简报问题',()=>setBriefingForm({text:selected.briefing.join('\n')}),busy)),
        briefingForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveBriefing()}},h('p',{className:'nonlit-muted'},'每行一问；原方法 13 问（结构/合同/解雇/福利/竞限/员工代表/数据/工签/行业/承包商/股权/D1 合规/易错点）。'),h('textarea',{'aria-label':'简报问题',rows:8,required:true,value:briefingForm.text,onChange:e=>setBriefingForm({text:e.target.value})}),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存简报'),button('取消',()=>setBriefingForm(null),busy))):h('p',{className:'nonlit-muted'},selected.briefing.length?selected.briefing.length+' 问已登记。':'简报未登记。'),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'开放事项（一事一 owner）'),button('新增事项',()=>setItemForm({id:'',category:'',item:'',owner:'',due:'',dependsOn:'',notes:'',status:'open'}),busy)),
        itemForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveItem()}},h('div',{className:'nonlit-fields'},h('label',null,'事项（更新时须按稳定 ID）',h('input',{'aria-label':'事项内容',required:true,value:itemForm.item,onChange:e=>setItemForm({...itemForm,item:e.target.value})})),h('label',null,'owner（一事一人）',h('input',{'aria-label':'owner',value:itemForm.owner,onChange:e=>setItemForm({...itemForm,owner:e.target.value})})),h('label',null,'到期日',h('input',{'aria-label':'到期日',type:'date',value:itemForm.due,onChange:e=>setItemForm({...itemForm,due:e.target.value})})),h('label',null,'依赖事项 ID（具名补齐）',h('input',{'aria-label':'依赖事项',value:itemForm.dependsOn,onChange:e=>setItemForm({...itemForm,dependsOn:e.target.value})})),h('label',null,'状态',h('select',{'aria-label':'状态',value:itemForm.status,onChange:e=>setItemForm({...itemForm,status:e.target.value})},h('option',{value:'open'},'open'),h('option',{value:'in-progress'},'in-progress'),h('option',{value:'done'},'done'),h('option',{value:'blocked'},'blocked')))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},itemForm.id?'按稳定 ID 更新':'新增事项'),button('取消',()=>setItemForm(null),busy))):null,
        h('table',{'aria-label':'扩张事项表',style:{width:'100%',borderCollapse:'collapse',marginTop:10}},h('thead',null,h('tr',null,['事项 / owner','依赖 / 状态','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.items.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.item),h('div',{className:'nonlit-muted'},row.owner||'owner 未登记',' · 到期 '+(row.due||'未登记')),h('div',{className:'nonlit-muted'},'来源 '+(row.source||'未登记'))),h('td',{style:leadCell},row.depends_on||'无依赖',h('div',null,row.status),row.blocked&&h('div',{style:{color:color.danger}},'⛔ 依赖未完成；unblock-ready='+(row.unblockReady?'是':'否')),row.reply_state&&h('div',{className:'nonlit-muted'},'答复已核销')),h('td',{style:leadCell},button('编辑',()=>setItemForm({id:row.id,category:row.category,item:row.item,owner:row.owner,due:row.due,dependsOn:row.depends_on,notes:row.notes,status:row.status,revision:row.revision}),busy),button('登记答复',()=>setReplyForm({id:row.id,revision:row.revision,reply:'',markDone:false}),busy)))))),
        replyForm&&h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveReply()}},h('p',{className:'nonlit-muted'},'回收 '+replyForm.id+' 的答复；勾选完成则核销并按 depends_on 解锁下游。'),h('textarea',{'aria-label':'答复内容',required:true,rows:3,value:replyForm.reply,onChange:e=>setReplyForm({...replyForm,reply:e.target.value})}),h('label',{style:{display:'flex',gap:8,alignItems:'center',marginTop:8}},h('input',{type:'checkbox','aria-label':'核销为完成',checked:replyForm.markDone,onChange:e=>setReplyForm({...replyForm,markDone:e.target.checked})}),' 核销为完成（done）'),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存答复'),button('取消',()=>setReplyForm(null),busy)))):
      rows.length?h('table',{'aria-label':'扩张计划列表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['国家 / 岗位','人数 / 首雇','状态'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.country,()=>run(()=>open(row.id)),busy),h('div',{className:'nonlit-muted'},row.roles)),h('td',{style:leadCell},row.headcount_12mo+' 人 · '+(row.first_hire_target||'未登记')),h('td',{style:leadCell},row.status))))):h('p',{className:'nonlit-muted'},'本项目还没有扩张计划。'))
  }
  function DataRequestPanel({ projectId, caseId }) {
    const [selected,setSelected]=useState(null),[form,setForm]=useState(null),[systemForm,setSystemForm]=useState(null),[exemptionForm,setExemptionForm]=useState(null),[letters,setLetters]=useState({}),[accounts,setAccounts]=useState([]),[accountId,setAccountId]=useState(''),[mailNotice,setMailNotice]=useState('')
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async id=>{const value=await api('/data-requests/item?id='+encodeURIComponent(id));setSelected(value);return value}
    useEffect(()=>{run(async()=>{const value=await api('/mail/accounts');setAccounts(value.accounts||[])})},[])
    const rightsLabels={access:'查阅/复制',deletion:'删除',portability:'可携',correction:'更正',objection:'反对',restriction:'限制', 'opt-out':'退出出售'}
    const saveRequest=()=>run(async()=>{const value=await api('/data-requests',{title:form.title,subjectRef:form.subjectRef||'',receivedAt:form.receivedAt,rights:form.rights,identityStatus:form.identityStatus,identityMethod:form.identityMethod||'',jurisdiction:form.jurisdiction||'',legalDeadlineRule:form.legalDeadlineRule,legalDeadline:form.legalDeadline||'',internalSla:form.internalSla||'',caseId:caseId||''});setForm(null);await refresh(value.request.id);setNotice('请求已登记；时钟自收到起算，身份核验不默认停钟。')})
    const saveSystem=()=>run(async()=>{await api('/data-requests/systems',{requestId:selected.request.id,systemName:systemForm.systemName,checkState:systemForm.checkState,dataFound:systemForm.dataFound||'',action:systemForm.action||'',receipt:systemForm.receipt||'',receiptState:systemForm.receiptState});await refresh(selected.request.id);setSystemForm(null);setNotice('系统登记已落账；未接通/待查在答复中如实列明。')})
    const decideExemption=exemption=>run(async()=>{await api('/data-requests/exemptions',{requestId:selected.request.id,exemptionId:exemption.id,expectedRevision:exemption.revision,state:'decided',decidedBy:exemption.decidedBy||'（律师）',decisionNote:exemption.decisionNote||''});await refresh(selected.request.id);setNotice('豁免已由律师决定；proposed 历史保留。')})
    const draft=(letter)=>run(async()=>{const value=await api('/data-requests/letters/draft',{requestId:selected.request.id,letter});setLetters(current=>({...current,[letter]:value}));setNotice('成品为草稿数据（零网络）；外部信不含内部豁免分析与风险注。')})
    const saveMailDraft=(letter)=>run(async()=>{const value=letters[letter];if(!value)throw new Error('先预览再保存');if(!accountId)throw new Error('请选择发件邮箱账号');await api('/mail/drafts/save',{account_id:accountId,to:value.to||'',cc:'',bcc:'',subject:value.subject,text:value.text,case_id:caseId||''});setMailNotice(letter+' 草稿已存入现邮件草稿箱（保存不发送；发送走现确认流）。')})
    const checkNames={pending:'待查',queried:'已查',unreachable:'未接通','no-data':'已查·无数据'}
    return h('section',{'data-data-request-panel':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'DSAR 两封信响应'),button('登记请求',()=>setForm({title:'',subjectRef:'',receivedAt:new Date().toLocaleDateString('sv-SE'),rights:['access'],identityStatus:'pending',identityMethod:'',jurisdiction:'',legalDeadlineRule:'',legalDeadline:'',internalSla:''}),busy,{style:primaryControl})),
      h('p',{className:'nonlit-muted'},'及时确认信与实质答复信分离（不合并到期限日发）；豁免 proposed→律师 decided；逐系统登记回执；姓名不进文件名；实际查询/删除由人工在现有工具执行。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),mailNotice&&h('p',{role:'status'},mailNotice),
      form?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveRequest()}},h('div',{className:'nonlit-fields'},h('label',null,'请求标题（不含姓名）',h('input',{'aria-label':'请求标题',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})})),h('label',null,'主体引用号',h('input',{'aria-label':'主体引用号',value:form.subjectRef,onChange:e=>setForm({...form,subjectRef:e.target.value})})),h('label',null,'收到日（时钟起点）',h('input',{'aria-label':'收到日',type:'date',required:true,value:form.receivedAt,onChange:e=>setForm({...form,receivedAt:e.target.value})})),h('label',null,'法域',h('input',{'aria-label':'法域',value:form.jurisdiction,onChange:e=>setForm({...form,jurisdiction:e.target.value})})),h('label',null,'法定时限规则（具名法源）',h('input',{'aria-label':'法定时限规则',required:true,placeholder:'如：GDPR Art.12(3) 一个月',value:form.legalDeadlineRule,onChange:e=>setForm({...form,legalDeadlineRule:e.target.value})})),h('label',null,'法定截止日',h('input',{'aria-label':'法定截止日',type:'date',value:form.legalDeadline,onChange:e=>setForm({...form,legalDeadline:e.target.value})})),h('label',null,'internal SLA（更紧则用）',h('input',{'aria-label':'internal SLA',type:'date',value:form.internalSla,onChange:e=>setForm({...form,internalSla:e.target.value})}))),h('label',null,'权利组合（组合请求拆 linked subtasks，副本类先行）'),h('div',{className:'nonlit-actions'},Object.entries(rightsLabels).map(([value,label])=>h('label',{key:value,style:{display:'flex',gap:6,alignItems:'center'}},h('input',{type:'checkbox','aria-label':'权利 '+label,checked:form.rights.includes(value),onChange:e=>setForm({...form,rights:e.target.checked?[...form.rights,value]:form.rights.filter(row=>row!==value)})}),label))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存请求'),button('取消',()=>setForm(null),busy))):
      selected?h('div',null,h('div',{className:'nonlit-actions'},h('strong',null,selected.request.title+' · '+selected.request.subject_ref+' · 收到 '+selected.request.received_at),h('span',{className:'nonlit-muted'},' · 法域 '+selected.request.jurisdiction+' · 身份 '+selected.request.identity_status+'（'+(selected.request.identity_method||'方法未登记')+'）'+(selected.request.identity_verified_at?' · 核验日 '+selected.request.identity_verified_at+'（时钟仍自收到起算）':''))),
        h('div',{className:'nonlit-actions',style:{marginTop:14}},h('h3',null,'逐系统覆盖'),button('登记系统',()=>setSystemForm({systemName:'',checkState:'pending',dataFound:'',action:'',receipt:'',receiptState:'unknown'}),busy)),
        h('table',{'aria-label':'系统覆盖表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['系统','状态','有无数据','动作','真实回执'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.systems.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},row.system_name),h('td',{style:leadCell},checkNames[row.check_state]||row.check_state),h('td',{style:leadCell},row.data_found||'—'),h('td',{style:leadCell},row.action||'—'),h('td',{style:leadCell},row.receipt_state,row.receipt&&h('div',{className:'nonlit-muted'},row.receipt)))))),
        systemForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();saveSystem()}},h('div',{className:'nonlit-fields'},h('label',null,'系统名',h('input',{'aria-label':'系统名',required:true,value:systemForm.systemName,onChange:e=>setSystemForm({...systemForm,systemName:e.target.value})})),h('label',null,'核查状态',h('select',{'aria-label':'核查状态',value:systemForm.checkState,onChange:e=>setSystemForm({...systemForm,checkState:e.target.value})},Object.entries(checkNames).map(([value,label])=>h('option',{key:value,value},label)))),h('label',null,'有无数据',h('input',{'aria-label':'有无数据',value:systemForm.dataFound,onChange:e=>setSystemForm({...systemForm,dataFound:e.target.value})})),h('label',null,'动作（保留/删除/更正）',h('input',{'aria-label':'动作',value:systemForm.action,onChange:e=>setSystemForm({...systemForm,action:e.target.value})})),h('label',null,'回执状态（只有 SMTP 事实才改）',h('select',{'aria-label':'回执状态',value:systemForm.receiptState,onChange:e=>setSystemForm({...systemForm,receiptState:e.target.value})},h('option',{value:'unknown'},'unknown'),h('option',{value:'confirmed'},'confirmed（SMTP 接纳）'),h('option',{value:'bounced'},'bounced（退回）')))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'落账'),button('取消',()=>setSystemForm(null),busy))):null,
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'豁免（proposed→律师 decided）'),button('登记 proposed 豁免',()=>setExemptionForm({item:'',basis:'',decisionNote:''}),busy)),
        exemptionForm?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();run(async()=>{await api('/data-requests/exemptions',{requestId:selected.request.id,item:exemptionForm.item,basis:exemptionForm.basis,decisionNote:exemptionForm.decisionNote||''});setExemptionForm(null);await refresh(selected.request.id)})}},h('div',{className:'nonlit-fields'},h('label',null,'豁免对象（记录/类别）',h('input',{'aria-label':'豁免对象',required:true,value:exemptionForm.item,onChange:e=>setExemptionForm({...exemptionForm,item:e.target.value})})),h('label',null,'依据线索（律师收窄前必填）',h('input',{'aria-label':'依据',required:true,value:exemptionForm.basis,onChange:e=>setExemptionForm({...exemptionForm,basis:e.target.value})}))),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'登记 proposed'),button('取消',()=>setExemptionForm(null),busy))):null,
        h('table',{'aria-label':'豁免表',style:{width:'100%',borderCollapse:'collapse',marginTop:10}},h('thead',null,h('tr',null,['对象','依据','状态','决定'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.exemptions.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},row.item),h('td',{style:leadCell},row.basis),h('td',{style:leadCell},row.state==='proposed'?'proposed（待律师收窄）':'decided'),h('td',{style:leadCell},row.decided_by||'—',row.state==='proposed'&&button('律师决定',()=>decideExemption(row),busy)))))),
        h('div',{className:'nonlit-actions',style:{marginTop:16}},h('h3',null,'双信与内部分析'),['acknowledgment','substantive','exemption-analysis'].map(letter=>button({acknowledgment:'及时确认信预览',substantive:'实质答复信预览','exemption-analysis':'内部豁免分析预览'}[letter],()=>draft(letter),busy,{key:letter}))),
        ['acknowledgment','substantive'].map(letter=>letters[letter]&&h('div',{key:letter,style:{border:'1px solid var(--ds-border)',padding:12,marginTop:10}},h('strong',null,letter+'（外部信）'),h('p',{className:'nonlit-muted'},'主题：'+letters[letter].subject),h('pre',{style:{whiteSpace:'pre-wrap',font:'inherit'}},letters[letter].text),h('p',{className:'nonlit-muted'},letters[letter].caveat),h('div',{className:'nonlit-actions'},h('select',{'aria-label':'发件邮箱',value:accountId,onChange:e=>setAccountId(e.target.value)},h('option',{value:''},'选择发件邮箱'),accounts.map(row=>h('option',{key:row.id,value:row.id},row.label+' <'+row.address+'>'))),button('存入邮件草稿箱（不发送）',()=>saveMailDraft(letter),busy||!accountId)))),
        letters['exemption-analysis']&&h('div',{style:{border:'1px solid var(--ds-danger)',padding:12,marginTop:10}},h('strong',null,'内部豁免分析（不外发）'),h('pre',{style:{whiteSpace:'pre-wrap',font:'inherit'}},letters['exemption-analysis'].text))):null)
  }
  /* ── P02-W16（A1168）：案件详情画像待核 tab。AI 原值/人工值/出处/缺口并排；
   * 只写差量带 expectedRevision；重抽不覆盖手工；主档回写只走现 five 字段 CAS 面；
   * 金额用现 centsTextOf/BigInt 口径展示（不换算不落浮点）。── */
  const registrationFields={ownerRole:'责任岗位',controller:'控制者',jointController:'共同控制者',processor:'处理者',controllers:'委托控制者及联系方式',
    purpose:'处理目的',processingCategories:'逐控制者处理类别',contact:'联系信息',representative:'代表',dpo:'数据保护官',subjects:'数据主体类别',dataCategories:'个人数据类别',
    recipients:'接收方类别',transfer:'传输目的地',safeguards:'适用保障',erasure:'分类删除期限',security:'安全措施'}
  const registrationChecks={risk:'权利风险',regular:'经常性处理',special:'特殊类别',criminal:'刑事记录',profiling:'画像分析',largeScaleSpecial:'大规模特殊数据',monitoring:'系统监测',contractGap:'处理合同缺口'}
  function registerFile(name,content,base64=false) {
    const url=URL.createObjectURL(new Blob([base64?Uint8Array.from(atob(content),c=>c.charCodeAt(0)):content]))
    const a=document.createElement('a')
    a.download=name;a.href=url;a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  const entryBox=(label,value,change,type='text',disabled=false)=>h('label',{key:label},label,h('input',{style:control,type,value:value??'',disabled,onChange:e=>change(e.target.value)}))
  const pickOne=(label,value,change,items,disabled=false)=>h('label',{key:label},label,h('select',{style:control,value:value||'',disabled,onChange:e=>change(e.target.value)},
    h('option',{value:''},'请选择'),...items.map(([key,title])=>h('option',{key,value:key},title))))
  function useRegister() {
    const [busy,lock]=useState(false),[error,report]=useState('')
    const run=async cb=>{
      lock(true);report('')
      try{await cb()}catch(e){report(e.message)}finally{lock(false)}
    }
    const act=(title,cb,disabled=false)=>button(title,()=>run(cb),busy||disabled)
    return {run,act,busy,warning:error&&h('p',{role:'alert'},error)}
  }
  function ComplianceRegisterTab({caseId}) {
    const {run,act,busy,warning}=useRegister()
    const fresh=()=>({activityId:'',role:'controller',fields:{},checks:{},checked:[],staff:'',expectedRevision:0})
    const [projectId,select]=useState(''),[data,load]=useState(null),[s,set]=useState(fresh),[file,show]=useState(null)
    const query=new URLSearchParams({caseId,projectId})
    const refresh=async()=>load(await api('/compliance?'+query))
    useEffect(()=>{run(refresh)},[projectId])
    const edit=item=>set({...item,expectedRevision:item.revision,checked:Object.keys(item.states).filter(key=>item.states[key]==='checked')})
    const save=async()=>{
      const {activity}=await api('/compliance/activities/save',{...s,caseId,projectId,staff:s.staff===''?'':Number(s.staff)})
      edit(activity);show(null);await refresh()
    }
    const generate=async reportId=>{
      show(reportId?await api('/compliance/report?'+query+'&reportId='+encodeURIComponent(reportId)):await api('/compliance/report',{caseId,projectId}))
      await refresh()
    }
    return h('section',{'aria-label':'合规登记'},warning,h('h3',null,'处理活动登记 · 待人工核对'),
      h('p',null,'留空为缺失，未知请填 unknown。不适用项请列明依据。字段齐全不代表措施有效，不代替个人数据检索。'),
      data&&pickOne('非诉项目',projectId,id=>{select(id);set(fresh());show(null);load(null)},data.projects.map(p=>[p.id,p.title]),busy),
      data&&!data.projects.length&&h('p',null,'请先在非诉项目中关联本案。'),
      data&&projectId&&h('div',null,
        ...data.activities.map(row=>h('p',{key:row.id},button(row.activityId+' · '+row.role+' r'+row.revision,()=>edit(row),busy),
          ' 30(5) '+row.exemption+' · 待办 '+(row.tasks.join(' / ')||'无')+' · '+Object.entries(row.states).map(([k,v])=>registrationFields[k]+' '+v).join('、'))),
        button('新活动',()=>set(fresh()),busy),
        entryBox('活动编号',s.activityId,v=>set({...s,activityId:v}),'text',!!s.id),
        pickOne('登记角色',s.role,role=>set({...fresh(),activityId:s.activityId,role:role||'controller'}),[['controller','控制者'],['processor','处理者']],!!s.id),
        h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))',gap:10,paddingBlock:14}},
          ...[...data.commonFields,...data.roleFields[s.role]].map(key=>h('div',{key},
            entryBox(registrationFields[key],s.fields[key],v=>set({...s,fields:{...s.fields,[key]:v},checked:s.checked.filter(k=>k!==key)})),
            h('label',null,h('input',{type:'checkbox',checked:s.checked.includes(key),disabled:!s.fields[key]||/^(unknown|未知)$/i.test(s.fields[key]),
              onChange:e=>set({...s,checked:e.target.checked?[...s.checked,key]:s.checked.filter(k=>k!==key)})}),'已核')))),
        h('h4',null,'30(5) 逐项检查及待办'),
        entryBox('员工人数',s.staff,v=>set({...s,staff:v}),'number'),
        ...data.signals.map(key=>pickOne(registrationChecks[key],String(s.checks[key]??'unknown'),v=>set({...s,checks:{...s.checks,[key]:!v||v==='unknown'?'unknown':v==='true'}}),
          [['unknown','未知'],['true','是'],['false','否']])),
        h('p',null,act('保存活动版本',save),act('生成报告',()=>generate(),!data.activities.length)),
        ...data.reports.map(r=>h('div',{key:r.id},act('历史报告 '+new Date(r.created_at).toLocaleString(),()=>generate(r.id)))),
        file&&h('div',null,h('code',null,file.reportId),
          button('下载 XLSX',()=>registerFile(file.reportId+'.xlsx',file.contentBase64,true)),
          button('下载 Markdown',()=>registerFile(file.reportId+'.md',file.markdown)),h('pre',{style:{whiteSpace:'pre-wrap'}},file.markdown))))
  }
  function EntityComplianceTab({caseId}) {
    const {run,act,busy,warning}=useRegister()
    const [data,load]=useState(null),[s,set]=useState({}),[filters,filter]=useState({dormantYears:5,certificateMonths:12})
    const query=new URLSearchParams({caseId,...filters})
    const refresh=async()=>load(await api('/entity-compliance/health?'+query))
    useEffect(()=>{run(refresh)},[])
    const input=(key,label,type)=>entryBox(label,s[key],v=>set({...s,[key]:v}),type)
    const imported=file=>run(async()=>{
      const base64=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result.split(',')[1])
        reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(file)
      })
      await api('/entity-compliance/import',{caseId,filename:file.name,base64})
      await refresh()
    })
    const save=async()=>{
      const old=data.items.find(r=>['clientId','jurisdiction','entityType','filingType','period'].every(key=>r[key]===s[key]))
      if(old&&!s.id&&!s.candidateId)throw Error('请打开当前记录核对版本后再修改')
      await api('/entity-compliance/filings/save',{...s,caseId,expectedRevision:s.revision??old?.revision??0,confirm:true})
      set({});await refresh()
    }
    const labels={unknown:'未知',pending:'待办理',overdue_unverified:'待核是否已报',filed:'已登记回执'}
    return h('section',{'aria-label':'实体合规'},warning,h('h3',null,'申报跟踪 · 日期仅供参考，以注册代理人日历为准，不自动申报或缴费'),
      ...Object.entries({asOf:'检查日',dormantYears:'沉睡年数',certificateMonths:'证书月数'}).map(([key,label])=>entryBox(label,filters[key],v=>filter({...filters,[key]:v}),key==='asOf'?'date':'number')),
      act('检查 30 / 60 / 90 天',refresh),
      act('导出申报 CSV',async()=>registerFile('申报.csv','\uFEFF'+(await api('/entity-compliance/export?'+query)).csv)),
      data&&h('div',null,
        ...data.items.map(r=>h('p',{key:r.id},button([r.name,r.jurisdiction,r.entityType,r.filingType,r.period,'r'+r.revision].join(' · '),()=>set({...r,candidateId:null})),
          ' '+(r.dueDate||'日期未知')+' '+labels[r.status]+' '+(r.window?r.window+' 天内':'')+' '+r.flags.join('、'))),
        h('label',null,'代理报告 ',h('input',{type:'file',disabled:busy,accept:'.pdf,.csv,.xlsx',onChange:e=>{if(e.target.files[0])imported(e.target.files[0])}})),
        h('p',null,'首行用 name、registrationNo 或 clientId。可列 jurisdiction、entityType、filingType、period、dueDate、lastFiledOn、evidenceRef、basis。PDF 须为分隔符文字表。'),
        ...data.candidates.map(c=>h('p',{key:c.id},c.source+' '+JSON.stringify(c.row),
          button(c.matchedId?'核对已匹配主体':'手工选择主体',()=>set({...c.row,id:undefined,revision:undefined,candidateId:c.id,clientId:c.matchedId||''})))),
        h('h4',null,'核对申报记录'),button('新记录',()=>set({})),
        pickOne('本案主体',s.clientId,v=>set({...s,clientId:v}),data.subjects.map(p=>[p.id,p.name+' '+p.registrationNo])),
        ...Object.entries({jurisdiction:'管辖地',entityType:'实体类型（未知填 unknown）',filingType:'申报事项',period:'所属期间',basis:'期限依据',feeSource:'费用来源',evidenceRef:'回执依据'}).map(([key,label])=>input(key,label)),
        ...Object.entries({dueDate:'到期日',lastFiledOn:'实报日期',verifiedOn:'核实日',lastActive:'最后活动日期',certificateDate:'证书日期'}).map(([key,label])=>input(key,label,'date')),
        act('已核对并确认登记',save,!s.clientId)))
  }
  /* ── P07-W02：案件事实候选（K0462）与『下一步』提示条（K0473，仅提示不阻断其他 tab）。 ── */
  function CaseFactCandidates({ caseId }) {
    const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=()=>run(async()=>setData(await api('/case-analysis/fact-candidates?caseId='+encodeURIComponent(caseId))))
    useEffect(()=>{refresh()},[caseId])
    const start=()=>run(async()=>{const value=await api('/case-analysis/fact-candidates',{caseId});setData(value);setNotice(value.existing?'同批已有候选（不重复请求）。':'已生成待人工核对事实候选。')})
    const decide=(candidateId,decision)=>run(async()=>{const value=await api('/case-analysis/fact-candidates',{caseId,runId:data.run.id,candidateId,decision,action:'decide'});setData(value);setNotice(decision==='adopt'?'候选已采纳并写入主档（留审计）。':'候选已驳回（保留候选记录）。')})
    return h('section',{'data-fact-candidates':true},
      h('h3',null,'事实候选（带出处，待人工采纳/驳回）'),h('p',{className:'muted'},'缺日期不编造、冲突值并列、同批未读材料明示；只有采纳才写主档并留审计。'),
      h('div',{className:'actions'},button('启动事实候选抽取',start,busy),button('刷新候选',refresh,busy)),
      error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
      data?.unreadMaterials?.length>0&&h('p',null,'同批未读材料：'+data.unreadMaterials.map(m=>m.name+'('+m.materialId+')').join('、')),
      data?.gaps?.length>0&&h('p',null,'缺口：'+data.gaps.join('；')),
      (data?.candidates||[]).map(c=>h('div',{key:c.id,'data-fact-candidate':c.id},h('strong',null,c.statement+' = '+c.value+'（'+(c.status||'pending')+'）'),(c.sourceRefs||[]).map((r,i)=>h('small',{key:i},' · 出处 '+r.materialId+' 第'+r.page+'页 「'+r.quote+'」')),c.status==='pending'&&h('span',null,' ',button('采纳',()=>decide(c.id,'adopt'),busy),button('驳回',()=>decide(c.id,'reject'),busy)))))
  }
  function CaseBlockersBanner({caseId}) {
    const [data,setData]=useState(null),[action,setAction]=useState('issue_identification')
    const refresh=async a=>{try{setData(await api('/case-analysis/blockers?caseId='+encodeURIComponent(caseId)+'&action='+encodeURIComponent(a||action)))}catch{setData({blockers:[]})}}
    useEffect(()=>{refresh()},[caseId])
    const blockers=data?.blockers||[]
    return h('section',{'data-next-step-blockers':true,'aria-label':'下一步提示',style:{padding:10,border:'1px solid var(--ds-border)',marginBottom:12}},
      h('div',null,h('strong',null,'下一步提示（仅提示，不阻断其他页签）'),' ',h('select',{'aria-label':'选择动作',value:action,onChange:e=>{setAction(e.target.value);refresh(e.target.value)}},[['issue_identification','争点提取'],['legal_research','法律研究'],['legal_analysis','法律分析'],['deliver','交付'],['write_local_doc','新建 DOCX']].map(([k,l])=>h('option',{key:k,value:k},l)))),
      blockers.length?h('ul',null,blockers.map(b=>h('li',{key:b.code,'data-blocker-code':b.code},b.message+' → '+b.nextAction))):h('p',{className:'muted'},'所选动作无阻断；写作与查材料可独立使用。'))
  }
  function ExtractionProfileTab({ caseId, caseRevision, onChanged }) {
    const [status,setStatus]=useState(null),[profile,setProfile]=useState(null),[form,setForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[model,setModel]=useState(''),[source,showSource]=useState(null),[extracting,setExtracting]=useState(false)
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>{showSource(null);setStatus(await api('/extraction/status?caseId='+encodeURIComponent(caseId)));const value=await api('/extraction/profile?caseId='+encodeURIComponent(caseId));setProfile(value.present?value:null)}
    useEffect(()=>{run(refresh)},[caseId])
    const startExtraction=()=>run(async()=>{
      if(profile&&!window.confirm('重抽不覆盖手工值：将按稳定实体 ID 保留人工差量并重新投影。确认继续？'))return
      setExtracting(true)
      try {
        const value=await api('/extraction/start',{caseId,model,confirm:true})
        setNotice(value.status==='stale'?'材料或主档已变化，仅保留过期草稿。':'已生成待核候选。')
      } finally {setExtracting(false);await refresh()}
    })
    const stop=async()=>{
      const current=await api('/extraction/status?caseId='+encodeURIComponent(caseId))
      if(current.lastRequest?.status==='running')await api('/extraction/stop',{caseId,requestId:current.lastRequest.id})
    }
    const patch=(path,delta)=>run(async()=>{
      await api('/extraction/overrides',{caseId,overrides:{[path]:delta},expectedRevision:profile.effectiveRevision})
      await refresh()
    })
    const patchUser=patchValue=>run(async()=>{
      await api('/extraction/overrides',{caseId,expectedRevision:profile.effectiveRevision,overrides:patchValue})
      await refresh()
    })
    const editField=(path,current)=>{
      const value=window.prompt('人工值（留空表示清空为 null；要恢复 AI 值请用还原按钮）',current??'')
      if(value===null)return
      patchUser({fields:{[path]:value===''?null:value}})
    }
    const locate=path=>run(async()=>showSource(await api('/extraction/source?'+new URLSearchParams({caseId,path}))))
    const saveOverride=()=>run(async()=>{await api('/extraction/overrides',{caseId,overrides:{[form.path]:{value:form.value,note:form.note||''}},expectedRevision:profile.effectiveRevision});await refresh();setForm(null);setNotice('人工差量已保存（AI 原值保留可对照；重抽不覆盖手工）。')})
    const applyField=(fieldKey,path)=>{const target=profile.effective[path];if(!target)return;run(async()=>{const saved=await api('/extraction/apply',{caseId,fields:{[fieldKey]:target.value},expectedRevision:caseRevision,profileRevision:profile.effectiveRevision});await refresh();onChanged?.();setNotice('已按现主档 CAS 回写 '+fieldKey+'（新版本 r'+saved.case.revision+'）。')})}
    if(!status)return h('p',{role:error?'alert':'status'},error||'读取画像状态…')
    return h('section',{'data-extraction-profile':true},
      h('p',{className:'muted'},'仅处理本案已登记全文，未读材料保留缺口。确认后由所选模型处理，不自动改主档、入账或启动期限。'),
      entryBox('模型 ID',model,setModel),
      button('确认并抽取本案',startExtraction,busy||!model.trim()),
      (extracting||status.lastRequest?.status==='running')&&button('停止抽取',()=>stop().catch(e=>setError(e.message))),
      source&&h('blockquote',null,source.name+' 第 '+source.page+' 页：'+source.before,h('mark',null,source.quote),source.after,button('收起原文',()=>showSource(null))),
      status.lastRequest?.status==='stale'&&h('details',null,h('summary',null,'仅存草稿 · 来源已变化'),h('pre',null,JSON.stringify(status.lastRequest.result.profile,null,2))),
      profile?.stale&&h('p',{role:'alert'},'主档或材料已变化，重抽后才能回写。'),
      ...((status.lastRequest?.result?.coverage||[]).map(d=>h('p',{key:d.materialId},d.name+' 已读 '+d.used+' / '+d.total+' 字 · 未读 '+(d.unreadRatio*100).toFixed(1)+'%'))),
      profile?.report&&h('p',null,'模型摘要（待核） '+profile.report),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status',className:'muted'},notice),
      h('p',{className:'muted'},'最近请求：'+(status.lastRequest?status.lastRequest.status+'（'+status.lastRequest.id+'）':'尚未发起')+' · 画像版本：'+(status.effectiveRevision??'—')+' · basis_revision：'+((profile?.basisRevision??profile?.effectiveProfile?.basisRevision)??'—')+' · 报告文书：'+(status.reportDocId||'未落盘')),
      button('重抽（保留手工值）',startExtraction,busy||!model.trim()),
      profile&&h('table',{'aria-label':'画像差量并排',style:{width:'100%',borderCollapse:'collapse',marginTop:10}},h('thead',null,h('tr',null,['字段','AI 原值','人工值','出处','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),
        h('tbody',null,Object.entries(profile.effective).sort((a,b)=>(a[1].order||0)-(b[1].order||0)).map(([path,entry])=>entry.hidden?h('tr',{key:path},h('td',{colSpan:5},path,button('恢复显示',()=>patch(path,{hidden:false}),busy))):h('tr',{key:path},
          h('td',{style:leadCell},path),
          h('td',{style:leadCell},profile.diff.ai.find(f=>f.path===path)?.value??'来源待核'),
          h('td',{style:leadCell},entry.origin==='lawyer'?h('strong',null,entry.value):h('span',{className:'muted'},'—'),entry.origin==='lawyer'&&entry.note?h('div',{className:'muted'},entry.note):null),
          h('td',{style:leadCell},entry.source?`${entry.source.materialId}${entry.source.page!=null?' p'+entry.source.page:''} block${entry.source.block??''}`:'—',
            entry.source?.quote?button('「'+String(entry.source.quote).slice(0,80)+'」',()=>locate(path),busy||profile.stale):null),
          h('td',{style:leadCell},button('人工差量',()=>setForm({path,value:entry.value,note:''}),busy),
            button('还原',()=>patch(path,null),busy),button('隐藏',()=>patch(path,{hidden:true}),busy),
            button('置顶',()=>patch(path,{order:Math.min(0,...Object.values(profile.effective).map(e=>e.order||0))-1}),busy),
            path.split(':')[0].endsWith('amount')&&/^\d+(\.\d{1,2})?$/.test(entry.value)&&h('small',null,centsTextOf(entry.value)+' 分'),
            path.startsWith('case_no:')?button('确认回写案号',()=>applyField('caseNo',path),busy||profile.stale||entry.orphan):
            ['title','caseNo','party','owner','stage'].includes(path)?button('回写主档',()=>applyField(path,path),busy||profile.stale):null)))),
        profile.diff.gaps.length?h('tfoot',null,h('tr',null,h('td',{colSpan:5,style:{...leadCell,color:color.danger}},'未核缺口：'+profile.diff.gaps.join('；')))):null),
      /* P07-W02 / A1169：稳定实体 ID 双层覆盖投影（AI 原值只读/人工值/出处/缺口并排；
       * 子表行隐藏·恢复·排序、字段清空 null、删覆盖恢复 AI 值；跨重启有效；同一
       * effectiveProfile 供展示/导出/提醒。 */
      profile?.effectiveProfile&&h('section',{'data-effective-profile':true,style:{marginTop:14}},
        h('h4',null,'有效画像投影（AI 原值 / 人工值 / 出处 / 缺口）'),
        Object.values(profile.effectiveProfile.scalars||{}).map(s=>h('div',{key:s.key,'data-scalar':s.key},
          h('strong',null,s.key),' · AI：'+s.aiValues.map(v=>v.value).join(' / '),
          ' · 人工/有效：'+(s.origin==='lawyer'?s.value:s.origin==='cleared'?'（清空）':s.value),
          ' · 出处：'+(s.source?.quote||s.source?.materialId||'—'),s.conflict?' · 冲突并列':'',
          button('改人工值',()=>editField(s.key,s.value),busy),
          button('还原 AI 值',()=>patchUser({remove_fields:[s.key]}),busy),
          button('清空',()=>patchUser({fields:{[s.key]:null}}),busy))),
        Object.entries(profile.effectiveProfile.rows||{}).map(([table,rows])=>h('div',{key:table,'data-subtable':table},
          h('h4',null,table+'（行按稳定实体 ID 定位；隐藏/恢复/排序入差量）'),
          rows.map((row,index)=>h('div',{key:row.id+(row.duplicate?'-dup':''),'data-row-id':row.id},
            h('strong',null,'#'+row.id+(row.deleted?'（已隐藏）':'')+(row.pendingReview?'（待核）':'')),
            row.deleted?button('恢复行',()=>patchUser({restored_rows:{[table]:[row.id]}}),busy):button('隐藏行',()=>patchUser({deleted_rows:{[table]:[row.id]}}),busy),
            button('上移',()=>{const ids=rows.map(r=>r.id);if(index>0){[ids[index-1],ids[index]]=[ids[index],ids[index-1]]}return patchUser({row_order:{[table]:ids}})},busy||index===0),
            button('下移',()=>{const ids=rows.map(r=>r.id);if(index<rows.length-1){[ids[index+1],ids[index]]=[ids[index],ids[index+1]]}return patchUser({row_order:{[table]:ids}})},busy||index===rows.length-1),
            Object.entries(row.cells||{}).map(([inner,cell])=>h('span',{key:inner,style:{marginLeft:8}},
              inner+'：'+(cell.origin==='cleared'?'（清空）':cell.value)+'（AI '+cell.aiValue+'）',
              button('改',()=>editField(cell.field,cell.value),busy),
              button('还原',()=>patchUser({remove_fields:[cell.field]}),busy))))))),
        profile.effectiveProfile.orphans?.length>0&&h('p',{className:'muted'},'孤儿差量（保留待人核）：'+profile.effectiveProfile.orphans.join('、')),
        profile.effectiveProfile.notice&&h('pre',{className:'muted',style:{whiteSpace:'pre-wrap'}},profile.effectiveProfile.notice)),
      profile&&form&&h('form',{'aria-label':'人工差量',onSubmit:e=>{e.preventDefault();saveOverride()},style:{padding:14,border:'1px solid var(--ds-border)',marginTop:10,display:'grid',gap:10}},
        h('strong',null,'人工差量：'+form.path),h('label',null,'律师值 ',h('input',{required:true,value:form.value,onChange:e=>setForm({...form,value:e.target.value}),style:control})),h('label',null,'备注（可选） ',h('input',{value:form.note,onChange:e=>setForm({...form,note:e.target.value}),style:control})),h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'按版本保存差量'),button('取消',()=>setForm(null),busy))))
  }
  /* ── P02-W16（A0407）：法官原话两阶段核查面板。选法院/案件/命题/排除法官从现
   * 事项上下文带入（不重复问已知资料）；公开侦察只线索旗+URL；权威全文逐引文核
   * exact quote/pincite/后史/author-joined 后才摘旗；无 pincite 不进可提交附件；
   * 可提交版排除未核旗，工作稿旗不静默移除；不利来源入 candor；产物经 docs
   * 登记 working/verified（研究主方法归 legal，本面板管理工作状态与登记）。
   * 附录/旗/pull-list 纯变换在 ./own-words-shared.js（与探针共用同一实现）。── */
  const { buildOwnWordsAppendix } = require('./own-words-shared.js')
  function OwnWordsPanel({ caseId, caseTitle, court }) {
    const DOC_API='/v1/dsh/plugin-api/api/juscite-docs'
    const [proposition,setProposition]=useState(''),[exclusions,setExclusions]=useState('')
    const [quotes,setQuotes]=useState([]),[form,setForm]=useState(null),[verifyForm,setVerifyForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const addScout=()=>run(async()=>{if(form.quote.trim()===''||form.url.trim()===''||form.judge.trim()==='')throw new Error('公开侦察需要法官、连续原文与 URL（线索旗，不算已核）');setQuotes(rows=>[...rows,{id:'q'+Date.now(),judge:form.judge.trim(),quote:form.quote.trim(),url:form.url.trim(),phase:'scout',pincite:'',authoredOrJoined:form.authoredOrJoined||'authored',subsequentHistory:'',candor:form.candor===true,flag:'⚑ 未核（仅公开来源线索）'}]);setForm(null);setNotice('已入侦察清单（全带旗）；权威全文逐引文核后才可摘旗。')})
    const verify=()=>run(async()=>{if(verifyForm.pincite.trim()==='')throw new Error('权威库核验必须给出 pincite；无 pincite 不摘旗、不进可提交附件');setQuotes(rows=>rows.map(row=>row.id===verifyForm.id?{...row,phase:'verified',pincite:verifyForm.pincite.trim(),subsequentHistory:verifyForm.subsequentHistory.trim(),authoredOrJoined:verifyForm.authoredOrJoined,flag:''}:row));setVerifyForm(null);setNotice('该引文已按权威全文核验并摘旗（含 pincite 与后史）。')})
    const registerVersion=(kind)=>run(async()=>{
      const appendix=buildOwnWordsAppendix({caseTitle,caseId,court,proposition,exclusions,quotes,kind})
      if(!appendix.ok)throw new Error(appendix.reason)
      const payload=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(DOC_API+'/documents/create','POST',JSON.stringify({title:'法官原话附录['+(kind==='verified'?'verified':'working')+']：'+(caseTitle||caseId),caseId,content:appendix.lines.join('\n'),artifactRole:'deliverable'}))
      const value=JSON.parse(payload.body)
      if(!payload.ok||value.ok===false)throw new Error(value.message||'docs 登记未完成')
      setNotice('已按现 docs 登记'+(kind==='verified'?' verified 可提交版':' working 工作稿')+'（文书 '+value.document.id+'；来源/pincite/版本随文保留）。')})
    const scouted=quotes.filter(row=>row.phase==='scout').length,verified=quotes.filter(row=>row.phase==='verified').length
    return h('section',{'data-own-words-panel':true},
      h('p',{className:'muted'},'两阶段：公开侦察全带旗（只线索旗+URL）→ 权威全文逐引文核 exact quote/pincite/后史/主笔或加入后摘旗。无 pincite 不进可提交附件；可提交版排除未核旗，工作稿旗不静默移除；不利权威必入 candor；报告所有行可回源。'),
      h('div',{className:'fields'},h('label',null,'法院（已带入，可改） ',h('input',{'aria-label':'法院',value:court,readOnly:true,style:{...control,opacity:.7}})),h('label',null,'案件（已带入） ',h('input',{'aria-label':'案件',value:caseTitle||caseId,readOnly:true,style:{...control,opacity:.7}})),
        h('label',null,'准确命题 ',h('input',{'aria-label':'命题',value:proposition,onChange:e=>setProposition(e.target.value),placeholder:'逐字命题，不是法律领域',style:control})),h('label',null,'排除法官（已带入事项上下文） ',h('input',{'aria-label':'排除法官',value:exclusions,onChange:e=>setExclusions(e.target.value),placeholder:'回避/已倾向等无需收集的法官',style:control}))),
      h('div',{className:'actions',style:{marginTop:10}},button('登记公开侦察引文',()=>setForm({judge:'',quote:'',url:'',authoredOrJoined:'authored',candor:false}),busy),button('登记 working 工作稿',()=>registerVersion('working'),busy||!quotes.length),button('登记 verified 可提交版',()=>registerVersion('verified'),busy||!verified)),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status',className:'muted'},notice),
      form&&h('form',{'aria-label':'侦察引文',onSubmit:e=>{e.preventDefault();addScout()},style:{padding:14,border:'1px solid var(--ds-border)',marginTop:10,display:'grid',gap:10}},
        h('label',null,'法官 ',h('input',{required:true,value:form.judge,onChange:e=>setForm({...form,judge:e.target.value}),style:control})),
        h('label',null,'连续原文 ',h('textarea',{required:true,value:form.quote,onChange:e=>setForm({...form,quote:e.target.value}),style:{...control,minHeight:60}})),
        h('label',null,'来源 URL（公开侦察） ',h('input',{required:true,value:form.url,onChange:e=>setForm({...form,url:e.target.value}),style:control})),
        h('label',null,' authored / joined ',h('select',{value:form.authoredOrJoined,onChange:e=>setForm({...form,authoredOrJoined:e.target.value}),style:control},h('option',{value:'authored'},'主笔 authored'),h('option',{value:'joined'},'加入 joined'))),
        h('label',{style:{display:'flex',gap:8,alignItems:'center'}},h('input',{type:'checkbox',checked:form.candor,onChange:e=>setForm({...form,candor:e.target.checked})}),' 这是对命题不利的权威（进 candor 坦诚栏）'),
        h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'入侦察清单（全带旗）'),button('取消',()=>setForm(null),busy))),
      quotes.length?h('table',{'aria-label':'法官原话横表',style:{width:'100%',borderCollapse:'collapse',marginTop:12}},h('thead',null,h('tr',null,['法官','原文/pincite','关系','后史','candor','状态','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),
        h('tbody',null,quotes.map(row=>h('tr',{key:row.id},
          h('td',{style:leadCell},row.judge),
          h('td',{style:leadCell},row.quote.length>60?row.quote.slice(0,60)+'…':row.quote,row.pincite&&h('div',{className:'muted'},'pincite '+row.pincite),h('div',{className:'muted'},row.url)),
          h('td',{style:leadCell},row.authoredOrJoined==='authored'?'主笔':'加入'),
          h('td',{style:leadCell},row.subsequentHistory||'—',row.phase==='verified'&&!row.subsequentHistory?h('div',{className:'muted'},'核验时未登记后史（如实，不编造）'):null),
          h('td',{style:leadCell},row.candor?'是（不利权威必列）':'—'),
          h('td',{style:leadCell},row.flag||'已核（摘旗）'),
          h('td',{style:leadCell},row.phase==='scout'?button('权威核验',()=>setVerifyForm({id:row.id,pincite:'',subsequentHistory:'',authoredOrJoined:row.authoredOrJoined}),busy):null)))))
        :h('p',{className:'muted',style:{marginTop:12}},'还没有引文。侦察来源一律带旗；零结果如实呈现，不编固定数量。'),
      verifyForm&&h('form',{'aria-label':'权威核验',onSubmit:e=>{e.preventDefault();verify()},style:{padding:14,border:'1px solid var(--ds-border)',marginTop:10,display:'grid',gap:10}},
        h('strong',null,'权威库逐引文核验'),h('label',null,'pincite（必填；无则不摘旗） ',h('input',{required:true,value:verifyForm.pincite,onChange:e=>setVerifyForm({...verifyForm,pincite:e.target.value}),style:control})),
        h('label',null,'后史（撤销/发回/限缩，如实） ',h('input',{value:verifyForm.subsequentHistory,onChange:e=>setVerifyForm({...verifyForm,subsequentHistory:e.target.value}),style:control})),
        h('label',null,' authored / joined ',h('select',{value:verifyForm.authoredOrJoined,onChange:e=>setVerifyForm({...verifyForm,authoredOrJoined:e.target.value}),style:control},h('option',{value:'authored'},'主笔 authored'),h('option',{value:'joined'},'加入 joined'))),
        h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'核验并摘旗'),button('取消',()=>setVerifyForm(null),busy))),
      verified+scouted>0&&h('div',{style:{marginTop:14}},h('h3',null,'逐法官 pull-list（工作稿，全旗保留）'),h('ul',null,[...new Set(quotes.map(row=>row.judge))].map(judge=>h('li',{key:judge},judge+'：'+quotes.filter(row=>row.judge===judge).map(row=>row.phase==='verified'?'已核('+row.pincite+')':'⚑未核').join('、'))))))
  }
  /* P08-W06（A0399）：来文监查面板——本案件件行的 feed 检查记录（court/docketId/source/
     timewindow/lastSuccessAt/coverage；失败游标不推进；quiet 只是 feed 状态，不等于
     案件无新事件）、文书候选（标注'类别为候选，须读原文'）、deadline lead 待核列表→
     单条确认投日程（重复确认不重复投）；可回本来件原文核对。 */
  function DocketWatchPanel({ caseId }) {
    const [rows, setRows] = useState([]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [form, setForm] = useState(null), [confirmLead, setConfirmLead] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => { const value = await api('/intake?caseId=' + encodeURIComponent(caseId) + '&archive=all'); setRows(value.records) }
    useEffect(() => { run(async () => { await load() }) }, [caseId])
    const saveCheck = () => run(async () => {
      const leads = form.leadTriggerFact.trim() ? [{ triggerFact: form.leadTriggerFact, basis: form.leadBasis, ruleVersion: form.leadRuleVersion, candidateDate: form.leadCandidateDate }] : []
      if (leads.length && !form.leadBasis.trim()) throw new Error('期限候选须带起算依据与规则版本（待核，不自动入日历）')
      await api('/intake/docket', { id: form.id, expectedRevision: form.revision, court: form.court, docketId: form.docketId, source: form.source, timewindow: form.timewindow, coverage: form.coverage, success: form.success === true, ...(form.success === true ? {} : { error: form.error }), quiet: form.quiet === true, ...(leads.length ? { deadlineLeads: leads } : {}) })
      setForm(null); await load(); setNotice('检查记录已保存；失败时 last-success 游标未推进。')
    })
    const submitConfirm = () => run(async () => {
      const result = await api('/intake/deadline-leads/confirm', { id: confirmLead.rowId, leadIndex: confirmLead.index, expectedRevision: confirmLead.revision, title: confirmLead.title, start: confirmLead.start })
      setConfirmLead(null); await load(); setNotice('已确认投日程：原生日程条目 ' + result.event.id + '（可回本来件原文核对）。')
    })
    const field = (label, key, type = 'text') => h('label', null, label, h('input', { 'aria-label': label, type, value: form[key] ?? '', onChange: (e) => setForm({ ...form, [key]: e.target.value }) }))
    const articleOf = (row) => h('article', { key: row.id, 'data-docket-row': row.id, style: { borderTop: '1px solid var(--ds-border)', padding: '12px 0' } },
      h('strong', null, row.title || '未命名来件'), h('span', { style: { color: color.muted } }, ' · ' + ({ pending: '待处理', converted: '已建档', cancelled: '已取消' }[row.status] || row.status)),
      row.recognition?.categoryCandidate ? h('p', { 'data-docket-candidate': true, style: { color: color.muted } }, '文书类别为候选：' + row.recognition.categoryCandidate + '（类别为候选，须读原文）') : null,
      h('details', null, h('summary', null, '本来件原文（可回原文核对）'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit' } }, row.text)),
      h('p', { style: { color: color.muted } }, `feed 检查：来源 ${row.docket.source || '未登记'} · 法院 ${row.docket.court || '未登记'} · 案号 ${row.docket.docketId || '未登记'} · 窗口 ${row.docket.timewindow || '未登记'} · last-success ${row.docket.lastSuccessAt || '尚无成功检查'} · 覆盖 ${row.docket.coverage || '未登记'}`),
      row.docket.error ? h('p', { role: 'note', style: { color: color.danger } }, '检查失败（last-success 游标未推进）：' + row.docket.error) : null,
      row.docket.quiet ? h('p', { role: 'note', style: { color: color.muted } }, 'feed 无新增（quiet 只是 feed 状态，不等于案件无新事件）') : null,
      row.deadlineLeads.length ? h('ul', { 'data-docket-leads': true }, row.deadlineLeads.map((lead, index) => h('li', { key: index },
        h('strong', null, '期限候选（待核）' + lead.candidateDate), ` · 触发事实 ${lead.triggerFact} · 起算依据 ${lead.basis} · 规则版本 ${lead.ruleVersion}`,
        lead.status === 'confirmed' ? h('span', { style: { color: color.muted } }, ' · 已确认投日程 ' + (lead.eventId || '') + '（' + (lead.confirmedAt || '') + '）')
          : button('确认投日程', () => setConfirmLead({ rowId: row.id, index, revision: row.revision, lead, title: lead.triggerFact, start: lead.candidateDate + 'T09:00:00+08:00' }), busy, { 'data-docket-confirm': index })))) : null,
      button('登记检查记录', () => setForm({ id: row.id, revision: row.revision, court: row.docket.court || '', docketId: row.docket.docketId || '', source: row.docket.source || '', timewindow: row.docket.timewindow || '', coverage: row.docket.coverage || '', success: true, error: '', quiet: false, leadTriggerFact: '', leadBasis: '', leadRuleVersion: '', leadCandidateDate: '' }), busy, { 'data-docket-check-open': row.id }),
      form?.id === row.id && h('form', { 'aria-label': '登记来文检查记录', onSubmit: (e) => { e.preventDefault(); saveCheck() }, style: { display: 'grid', gap: 8, padding: '10px 0' } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, field('检查来源（手动上传或真实已配置的 feed）', 'source'), field('法院', 'court'), field('法院案号 docketId', 'docketId'), field('时间窗口', 'timewindow')),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
          field('本次覆盖范围（迟到如实记录）', 'coverage'),
          h('label', { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: form.success === true, onChange: (e) => setForm({ ...form, success: e.target.checked }) }), '本次检查成功（游标推进）'),
          h('label', { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: form.quiet === true, onChange: (e) => setForm({ ...form, quiet: e.target.checked }) }), 'feed 无新增（quiet）')),
        !form.success && field('失败原因（游标不推进）', 'error'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, field('期限候选：触发事实', 'leadTriggerFact'), field('起算依据', 'leadBasis'), field('规则版本', 'leadRuleVersion'), field('候选日（YYYY-MM-DD，待核）', 'leadCandidateDate')),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存检查记录'), button('取消', () => setForm(null), busy))),
      confirmLead?.rowId === row.id && h('form', { 'aria-label': '确认期限候选投日程', onSubmit: (e) => { e.preventDefault(); submitConfirm() }, style: { display: 'grid', gap: 8, padding: '10px 0', border: '1px solid var(--ds-border)' } },
        h('p', { style: { margin: 0 } }, '确认期限候选投日程（人核后标题与时间；候选日不自动入日历）'),
        h('label', null, '日程标题 ', h('input', { required: true, 'aria-label': '日程标题', value: confirmLead.title, style: control, onChange: (e) => setConfirmLead({ ...confirmLead, title: e.target.value }) })),
        h('label', null, '日程时间（ISO，人工确认） ', h('input', { required: true, 'aria-label': '日程时间', value: confirmLead.start, style: control, onChange: (e) => setConfirmLead({ ...confirmLead, start: e.target.value }) })),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '确认投日程'), button('取消确认', () => setConfirmLead(null), busy))))
    return h('div', { 'data-docket-watch': true, style: { color: color.text } },
      h('p', { style: { color: color.muted } }, '来文监查：feed 检查记录与期限候选待核。模型给出的文书类别只是候选，必须读原文；quiet 只是 feed 状态，不等于案件无新事件；确认后的期限才投现日程。'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      rows.length ? rows.map((row) => articleOf(row)) : h('p', { style: { color: color.muted } }, '本案暂无来件记录；来件经人审建档后在此显示 feed 检查与期限候选。'))
  }

  /* P08-W06（A0028）：续约窗口面板——合同行显示 term_end/send_by/窗口分级（0-13/14-44/
     45-89/UNKNOWN）；'启动批处理'人工确认后逐条计算，各档显示、错过窗口单列；无取消
     回执显示'未见证据'；CLM 与签署件冲突两条并存待确认；节假日未知 UNKNOWN+原始日期。 */
  function RenewalWindowPanel({ projectId, caseId }) {
    const [deals, setDeals] = useState([]), [reports, setReports] = useState({}), [detail, setDetail] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [confirmDeal, setConfirmDeal] = useState(null), [edit, setEdit] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      const value = await api('/deals' + (caseId ? '?caseId=' + encodeURIComponent(caseId) : ''))
      setDeals(value.deals.filter((row) => !projectId || true))
      const items = await Promise.all(value.deals.map((row) => api('/deals/item?id=' + encodeURIComponent(row.id)).then((item) => [row.id, item]).catch(() => [row.id, null])))
      setDetail(Object.fromEntries(items.filter((pair) => pair[1])))
    }
    useEffect(() => { run(async () => { await load() }) }, [caseId])
    const grade = (dealId) => run(async () => {
      const result = await api('/deals/renewals/grade', { dealId })
      setReports((current) => ({ ...current, [dealId]: result }))
      setNotice(`批处理完成：窗口内 ${result.counts.inWindow} 条、错过 ${result.counts.missed} 条、UNKNOWN ${result.counts.unknown} 条、90+不入清单 ${result.counts.notListed} 条；结果为待核安排，真正取消/发送由律师控制。`)
    })
    const saveEdit = () => run(async () => {
      await api('/deals/contracts/update', { id: edit.contractId, expectedRevision: edit.revision, term_end: edit.term_end, renewal_period: edit.renewal_period, notice_method: edit.notice_method, cancel_effective: edit.cancel_effective, transit_buffer_days: edit.transit_buffer_days === '' ? undefined : Number(edit.transit_buffer_days), send_by: edit.send_by, dateBasis: { calendar: edit.calendar, receipt: edit.receipt, clause_quote: edit.clause_quote, source_version: edit.source_version, ...(edit.clm_term_end ? { clm: { term_end: edit.clm_term_end } } : {}) } })
      setEdit(null); await load(); setNotice('续约窗口字段已保存；请重新启动批处理核对分级。')
    })
    const reportOf = (dealId) => reports[dealId]
    return h('section', { 'data-renewal-window': true, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 20, marginTop: 28 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' } }, h('h2', null, '续约窗口'), h('span', { style: { color: color.muted } }, '方法资产：renewal-tracker（0–13/14–44/45–89 分级；寄送缓冲只改 send_by 档不改 cancel 日期）')),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      deals.length ? deals.map((deal) => h('div', { key: deal.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '12px 0' } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
          h('strong', null, deal.title), h('span', { style: { color: color.muted } }, deal.id),
          confirmDeal?.id === deal.id ? h(React.Fragment, null, button('确认启动批处理', () => { setConfirmDeal(null); grade(deal.id) }, busy, { 'data-renewal-grade-confirm': deal.id }), button('取消', () => setConfirmDeal(null), busy))
            : button('启动批处理', () => setConfirmDeal({ id: deal.id }), busy, { 'data-renewal-grade-open': deal.id })),
        reportOf(deal.id) && h('div', { 'data-renewal-report': deal.id },
          ['0-13', '14-44', '45-89'].map((band) => h('div', { key: band, style: { margin: '8px 0' } },
            h('strong', null, band + ' 天档（' + reportOf(deal.id).windows[band].length + '）'),
            reportOf(deal.id).windows[band].length ? h('ul', null, reportOf(deal.id).windows[band].map((row) => h('li', { key: row.contractId, 'data-renewal-row': row.contractId },
              `${row.name} · 当期期末 ${row.currentTermEnd || '未登记'} · 取消生效 ${row.cancelEffective || '未登记'} · 寄送基准 ${row.sendBy || '未登记'} · 分级 ${row.grade} · 提醒基准 ${row.alertBasis ? '已按' + (row.computedSendBy && row.alertBasis === row.sendBy ? 'send_by' : 'cancel_effective') : '未定'}`,
              row.receipt === '未见证据' ? h('span', { style: { color: color.muted } }, ' · 取消回执：未见证据（不等于未取消）') : h('span', { style: { color: color.muted } }, ' · 取消回执已登记'),
              row.clmConflict ? h('span', { style: { color: color.danger } }, ' · CLM 与签署件冲突：CLM ' + row.clmConflict.clmTermEnd + ' / 签署件 ' + row.clmConflict.signedTermEnd + '（并存待确认）') : null,
              button('编辑续约字段', () => setEdit({ contractId: row.contractId, revision: (detail[deal.id]?.contracts || []).find((c) => c.id === row.contractId)?.revision, ...row, calendar: row.dateBasis.calendar || '', receipt: row.dateBasis.receipt || '', clause_quote: row.clauseQuote, source_version: row.sourceVersion, clm_term_end: row.clmConflict?.clmTermEnd || row.dateBasis.clm?.term_end || '' }), busy, { 'data-renewal-edit': row.contractId })))) : h('span', { style: { color: color.muted } }, '（无）'))),
          reportOf(deal.id).missed.length ? h('div', { 'data-renewal-missed': true }, h('strong', { style: { color: color.danger } }, '错过窗口（单列风险）'), h('ul', null, reportOf(deal.id).missed.map((row) => h('li', { key: row.contractId }, `${row.name} · 取消生效 ${row.cancelEffective || row.currentTermEnd} 已过；保留条款依据：${row.clauseQuote || '未登记'}（版本 ${row.sourceVersion || '未登记'}）`)))) : null,
          reportOf(deal.id).unknown.length ? h('div', null, h('strong', null, 'UNKNOWN（日历未知，显示原始日期）'), h('ul', null, reportOf(deal.id).unknown.map((row) => h('li', { key: row.contractId }, `${row.name} · 原始日期 取消生效 ${row.cancelEffective || '未登记'} / 当期期末 ${row.currentTermEnd || '未登记'}（不套美国日历/诉讼顺延）`)))) : null),
        (detail[deal.id]?.contracts || []).length ? h('details', null, h('summary', null, '本交易合同行（' + detail[deal.id].contracts.length + '）'), h('ul', null, detail[deal.id].contracts.map((row) => h('li', { key: row.id }, row.name + ' · 期末 ' + (row.term_end || '未登记') + ' · 分级 ' + (row.window_grade || '未分级'))))) : h('p', { style: { color: color.muted } }, '本交易尚无合同行；合同经交割后整合/披露清单登记。')))
        : h('p', { style: { color: color.muted } }, caseId ? '本项目关联案件暂无交易主档（deals）；可在合同登记建立后使用。' : '尚无交易主档；续约窗口登记在交易主档的合同行上。'),
      edit && h('form', { 'aria-label': '编辑续约窗口字段', onSubmit: (e) => { e.preventDefault(); saveEdit() }, style: { display: 'grid', gap: 8, padding: 12, border: '1px solid var(--ds-border)', marginTop: 12 } },
        h('strong', null, '编辑续约窗口字段（' + edit.name + '）'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h('label', null, '当期期末 ', h('input', { 'aria-label': '当期期末', type: 'date', value: edit.term_end || '', style: control, onChange: (e) => setEdit({ ...edit, term_end: e.target.value }) })),
          h('label', null, '续约期（如 1y/12m） ', h('input', { 'aria-label': '续约期', value: edit.renewal_period || '', style: control, onChange: (e) => setEdit({ ...edit, renewal_period: e.target.value }) })),
          h('label', null, '通知方式 ', h('input', { 'aria-label': '通知方式', value: edit.notice_method || '', style: control, onChange: (e) => setEdit({ ...edit, notice_method: e.target.value }) })),
          h('label', null, '取消生效日 ', h('input', { 'aria-label': '取消生效日', type: 'date', value: edit.cancel_effective || '', style: control, onChange: (e) => setEdit({ ...edit, cancel_effective: e.target.value }) })),
          h('label', null, '寄送缓冲（天） ', h('input', { 'aria-label': '寄送缓冲天', value: edit.transit_buffer_days ?? '', style: control, onChange: (e) => setEdit({ ...edit, transit_buffer_days: e.target.value }) })),
          h('label', null, '寄送基准日 ', h('input', { 'aria-label': '寄送基准日', type: 'date', value: edit.send_by || '', style: control, onChange: (e) => setEdit({ ...edit, send_by: e.target.value }) }))),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h('label', null, '日历 ', h('select', { 'aria-label': '日历未知标记', value: edit.calendar, style: control, onChange: (e) => setEdit({ ...edit, calendar: e.target.value }) }, h('option', { value: '' }, '已知'), h('option', { value: 'UNKNOWN' }, 'UNKNOWN（节假日未知）'))),
          h('label', null, '取消回执 ', h('input', { 'aria-label': '取消回执', value: edit.receipt || '', placeholder: '留空=未见证据', style: control, onChange: (e) => setEdit({ ...edit, receipt: e.target.value }) })),
          h('label', null, '条款原文 quote ', h('input', { 'aria-label': '条款原文', value: edit.clause_quote || '', style: control, onChange: (e) => setEdit({ ...edit, clause_quote: e.target.value }) })),
          h('label', null, '登记版本 ', h('input', { 'aria-label': '登记版本', value: edit.source_version || '', style: control, onChange: (e) => setEdit({ ...edit, source_version: e.target.value }) })),
          h('label', null, 'CLM 期末（对照） ', h('input', { 'aria-label': 'CLM期末对照', value: edit.clm_term_end || '', style: control, onChange: (e) => setEdit({ ...edit, clm_term_end: e.target.value }) }))),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy || !edit.revision }, '保存续约字段'), button('取消编辑', () => setEdit(null), busy))))
  }

  /* P08-W06（A0333）：休假登记面板——clock 列表（义务人/触发事实/暂停规则/引用），
     需行动项突出且保留全部分母；'创建提醒'显式调用（成功显示原生任务 ID，失败不改
     业务已办状态）；30h/40h 各按登记单位核算，不默认同额度；两并行制度各保时钟。 */
  function LeaveRegisterPanel({ projectId }) {
    const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [form, setForm] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => { setData(await api('/leave?matterId=' + encodeURIComponent(projectId || ''))) }
    useEffect(() => { run(async () => { await load() }) }, [projectId])
    const clockField = (prefix, index, label, key) => h('label', null, `${label}（clock ${index + 1}）`, h('input', { required: true, 'aria-label': `${label} clock${index + 1}`, value: form[prefix + key], onChange: (e) => setForm({ ...form, [prefix + key]: e.target.value }) }))
    const saveEntry = () => run(async () => {
      await api('/leave/save', { matter_id: projectId || '', employee_ref: form.employee_ref, work_location: form.work_location, policy_name: form.policy_name,
        entitlement_source: form.entitlement_source, entitlement_version: form.entitlement_version, start_fact: form.start_fact, normal_schedule: form.normal_schedule, notes: form.notes,
        used_units: [{ label: form.unit_label, unit: form.unit_name, quantity: form.unit_quantity }],
        parallel_clocks: [
          { owner: form.c0_owner, trigger_fact: form.c0_trigger_fact, calendar_basis: form.c0_calendar_basis, pause_rules: form.c0_pause_rules, citation: form.c0_citation, status: 'open' },
          { owner: form.c1_owner, trigger_fact: form.c1_trigger_fact, calendar_basis: form.c1_calendar_basis, pause_rules: form.c1_pause_rules, citation: form.c1_citation, status: 'open' },
        ] })
      setForm(null); await load(); setNotice('休假登记已保存；两个并行 clock 分列（申请复职窗与雇主义务不混同一due）；提醒只在明确创建后存在。')
    })
    const remind = (entry, index) => run(async () => {
      const result = await api('/leave/remind', { id: entry.id, clockIndex: index, expectedRevision: entry.revision })
      await load(); setNotice(result.partial?.task || ('已创建原生日程待办，任务 ID：' + result.task.id + '（业务已办状态未改动）。'))
    })
    const markDone = (entry, index) => run(async () => { await api('/leave/clocks/state', { id: entry.id, clockIndex: index, status: 'met', expectedRevision: entry.revision }); await load(); setNotice('clock 已标记 met（人核）。') })
    const blank = () => ({ employee_ref: '', work_location: '', policy_name: '', entitlement_source: '', entitlement_version: '', start_fact: '', normal_schedule: '', notes: '', unit_label: '主制度已用', unit_name: '', unit_quantity: '',
      c0_owner: '', c0_trigger_fact: '', c0_calendar_basis: '', c0_pause_rules: '', c0_citation: '', c1_owner: '', c1_trigger_fact: '', c1_calendar_basis: '', c1_pause_rules: '', c1_citation: '' })
    const entryField = (label, key) => h('label', null, label, h('input', { required: !['notes', 'unit_name', 'unit_quantity'].includes(key), 'aria-label': label, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }))
    return h('section', { 'data-leave-register': true, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 20, marginTop: 28 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' } },
        h('h2', null, '休假登记'),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          data ? h('span', { style: { color: color.muted } }, `分母 ${data.decisionPoints.total} 条登记 / ${data.decisionPoints.clockTotal} 个 clock，需行动 ${data.decisionPoints.open} 条（不隐藏分母）`) : null,
          button('登记休假', () => setForm(blank()), busy, { 'data-leave-new': true }))),
      h('p', { style: { color: color.muted } }, '方法资产：leave-tracker（真实排班/并行时钟/研究规则）。资格与期限全部人工登记，不从 40 小时或默认法表推算；无规则来源的新法域期限按登记显示 unknown；周期执行不自动发解雇/拒绝休假/HR 消息。'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      form ? h('form', { 'aria-label': '登记休假', onSubmit: (e) => { e.preventDefault(); saveEntry() }, style: { display: 'grid', gap: 10, padding: 12, border: '1px solid var(--ds-border)' } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          entryField('员工标识（稳定 ID/化名）', 'employee_ref'), entryField('工作地（决定适用规则）', 'work_location'), entryField('制度名称', 'policy_name'),
          entryField('entitlement 来源（引用）', 'entitlement_source'), entryField('entitlement 来源版本', 'entitlement_version'),
          entryField('起算事实', 'start_fact'), entryField('实际正常排班（如 30h/周）', 'normal_schedule')),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          entryField('已用额度标签', 'unit_label'), entryField('计量单位（小时/天/周）', 'unit_name'), entryField('已用数量', 'unit_quantity'), entryField('备注（HRIS 断链时明告覆盖范围）', 'notes')),
        h('fieldset', { style: { border: '1px solid var(--ds-border)', padding: 10 } }, h('legend', null, '并行 clock 1（申请复职窗——雇员义务）'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, clockField('c0_', 0, '义务人', 'owner'), clockField('c0_', 0, '触发事实', 'trigger_fact'), clockField('c0_', 0, '日历或工作日', 'calendar_basis'), clockField('c0_', 0, '暂停补正规则', 'pause_rules'), clockField('c0_', 0, '引用', 'citation'))),
        h('fieldset', { style: { border: '1px solid var(--ds-border)', padding: 10 } }, h('legend', null, '并行 clock 2（雇主义务——安置/复职）'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, clockField('c1_', 1, '义务人', 'owner'), clockField('c1_', 1, '触发事实', 'trigger_fact'), clockField('c1_', 1, '日历或工作日', 'calendar_basis'), clockField('c1_', 1, '暂停补正规则', 'pause_rules'), clockField('c1_', 1, '引用', 'citation'))),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存休假登记'), button('取消登记', () => setForm(null), busy)))
      : null,
      data?.records.length ? data.records.map((entry) => h('article', { key: entry.id, 'data-leave-entry': entry.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '12px 0' } },
        h('strong', null, entry.employee_ref), h('span', { style: { color: color.muted } }, ` · ${entry.work_location} · ${entry.policy_name} · 排班 ${entry.normal_schedule} · entitlement ${entry.entitlement_source}（${entry.entitlement_version || '版本未登记'}） · 登记更新 ${entry.last_updated_at || '未登记'}`),
        entry.used_units.map((unit, index) => h('p', { key: index, style: { color: color.muted, margin: '4px 0' } }, `已用额度：${unit.label} ${unit.quantity || '未登记'} ${unit.unit || '（单位按登记）'}`)),
        entry.notes ? h('p', { style: { color: color.muted } }, '备注：' + entry.notes) : null,
        h('ul', null, entry.parallel_clocks.map((clock, index) => h('li', { key: index, 'data-leave-clock': index, style: clock.status === 'open' ? { color: color.danger } : { color: color.muted } },
          h('strong', null, ({ open: '需行动', met: '已处理', unknown: 'unknown（无规则来源，不自动推算）' })[clock.status] || clock.status),
          ` · 义务人 ${clock.owner} · 触发事实 ${clock.trigger_fact} · ${clock.calendar_basis} · 暂停/补正 ${clock.pause_rules} · 引用 ${clock.citation}`,
          clock.task_id ? h('span', null, ` · 提醒任务 ${clock.task_id}`) : null,
          clock.task_error ? h('span', { style: { color: color.danger } }, ' · ' + clock.task_error) : null,
          h('span', null, ' '),
          clock.status === 'open' ? button('创建提醒', () => remind(entry, index), busy, { 'data-leave-remind': index }) : null,
          clock.status === 'open' ? button('标记已处理', () => markDone(entry, index), busy) : null)))))
        : h('p', { style: { color: color.muted } }, '本顾问事项暂无休假登记；登记后逐 clock 显示义务人/触发事实/暂停规则/引用。'))
  }

  async function loadCatalogModels() {
    const request = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
    if (typeof request !== 'function') return []
    const response = await request('/v1/runtime/models', 'GET')
    if (!response || !response.ok) return []
    let data = {}
    try { data = JSON.parse(response.body || '{}') } catch { return [] }
    const ids = []
    const add = id => { if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) ids.push(id.trim()) }
    for (const key of ['primary', 'pro', 'flash']) add(data.catalog?.[key])
    for (const entry of data.catalog?.entries || []) add(entry)
    for (const provider of data.providers || []) for (const item of provider.models || []) add(typeof item === 'string' ? item : item?.modelID ?? item?.id)
    return ids
  }

  /* P04-W08（A1300）：案件详情「模拟庭审」tab——四模式卡片、角色模型下拉（读现模型目录）、
     证据/焦点多选、回合列表（human 深色 / assumption 黄标 / cited 来源链接）、等待人工发言、
     partial/cancelled 失败角色与 usage 对账、报告与 DOCX 导出、按 run id 恢复。 */
  function TrialRehearsalPanel({ caseId, evidence = [], parties = [], caseRevision, api: call }) {
    const [mode, setMode] = useState('procedure')
    const [models, setModels] = useState([])
    const [roleModels, setRoleModels] = useState({ plaintiff: '', defendant: '', judge: '' })
    const [roleParties, setRoleParties] = useState({ plaintiff: '', defendant: '', judge: '' })
    const [evidenceIds, setEvidenceIds] = useState([])
    const [focusPick, setFocusPick] = useState([])
    const [focusInput, setFocusInput] = useState('')
    const [level, setLevel] = useState('first')
    const [rounds, setRounds] = useState(3)
    const [runs, setRuns] = useState([])
    const [run, setRun] = useState(null)
    const [turns, setTurns] = useState([])
    const [failures, setFailures] = useState([])
    const [speech, setSpeech] = useState('')
    const [report, setReport] = useState(null)
    const [exported, setExported] = useState(null)
    const [waitingHint, setWaitingHint] = useState('')
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const runOp = async (fn, ok) => {
      setBusy(true); setError(''); setNotice('')
      try { const value = await fn(); if (ok) setNotice(ok); return value }
      catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + (e.message || '操作未完成')); return null }
      finally { setBusy(false) }
    }
    const loadItem = async id => {
      const item = await call('/trial/item?id=' + encodeURIComponent(id))
      setRun(item.run); setTurns(item.turns || []); setFailures(item.failures || [])
      if (item.report) setReport(item.report)
      return item
    }
    const loadRuns = async () => {
      const list = await call('/trial/runs?caseId=' + encodeURIComponent(caseId))
      const items = list.items || []
      setRuns(items)
      let target = ''
      try {
        const saved = window.sessionStorage?.getItem('juscite-trial-run:' + caseId)
        if (saved && items.some(r => r.id === saved)) target = saved
      } catch { /* sessionStorage 不可用则退回最新 run */ }
      if (!target && items[0]) target = items[0].id
      if (target) await loadItem(target)
      return list
    }
    useEffect(() => {
      let active = true
      loadCatalogModels().then(list => {
        if (!active) return
        setModels(list)
        setRoleModels(prev => ({ plaintiff: prev.plaintiff || list[0] || '', defendant: prev.defendant || list[1] || list[0] || '', judge: prev.judge || list[2] || list[0] || '' }))
      }).catch(() => {})
      loadRuns().catch(e => { if (active) setError(e.message) })
      return () => { active = false }
    }, [caseId])
    const pickRun = id => runOp(async () => {
      try { window.sessionStorage?.setItem('juscite-trial-run:' + caseId, id) } catch { /* ignore */ }
      setReport(null); setExported(null); setWaitingHint(''); await loadItem(id)
    })
    const toggle = (list, setList, id) => setList(list.includes(id) ? list.filter(x => x !== id) : [...list, id])
    const modelSelect = (role, label) => h('label', { key: role, style: { display: 'grid', gap: 4 } }, label,
      h('select', { 'aria-label': label + '模型', 'data-trial-role-model': role, value: roleModels[role], style: control, disabled: busy, onChange: e => setRoleModels(prev => ({ ...prev, [role]: e.target.value })) },
        h('option', { value: '' }, models.length ? '请选择模型' : '模型目录不可用'),
        ...models.map(m => h('option', { key: m, value: m }, m))),
      h('select', { 'aria-label': label + '委托人绑定', 'data-trial-role-party': role, value: roleParties[role], style: control, disabled: busy, onChange: e => setRoleParties(prev => ({ ...prev, [role]: e.target.value })) },
        h('option', { value: '' }, '不绑定 partyId'),
        ...(parties || []).map(p => h('option', { key: p.id, value: p.id }, `${p.name} · ${p.role || '当事人'} · ${p.id}`))))
    const focusOptions = mode === 'debate'
      ? [...new Set([...evidence.filter(e => evidenceIds.includes(e.id)).map(e => '证据焦点：' + e.name), ...focusPick])]
      : []
    const start = () => runOp(async () => {
      const roles = ['plaintiff', 'defendant', 'judge'].filter(role => roleModels[role]).map(role => ({ role, model: roleModels[role], ...(roleParties[role] ? { partyId: roleParties[role] } : {}) }))
      const focusIds = mode === 'debate' ? [...new Set([...focusOptions, ...focusInput.split(/[\n,，]/).map(s => s.trim()).filter(Boolean)])] : []
      const value = await call('/trial/start', { caseId, mode, roles, evidenceIds, focusIds, level, rounds: Number(rounds) || 3 })
      try { window.sessionStorage?.setItem('juscite-trial-run:' + caseId, value.run.id) } catch { /* ignore */ }
      setReport(null); setExported(null); setWaitingHint('')
      await loadItem(value.run.id); await loadRuns()
      return value
    }, '演练已创建')
    const advance = () => runOp(async () => {
      const value = await call('/trial/advance', { id: run.id, expectedRevision: run.revision })
      setWaitingHint(value.status === 'waiting' ? `需人工发言：${value.stage} · ${value.nextRole || ''}${value.hint ? ' · ' + value.hint : ''}` : '')
      await loadItem(run.id); return value
    })
    const speak = () => runOp(async () => {
      const value = await call('/trial/speak', { id: run.id, text: speech, expectedRevision: run.revision })
      setSpeech('')
      setWaitingHint(value.status === 'waiting' ? `仍需人工发言：${value.stage} · ${value.nextRole || ''}` : '')
      await loadItem(run.id); return value
    })
    const cancel = () => runOp(async () => { const value = await call('/trial/cancel', { id: run.id }); setWaitingHint(''); await loadItem(run.id); return value }, '已取消演练')
    const makeReport = () => runOp(async () => { const value = await call('/trial/report?id=' + encodeURIComponent(run.id)); setReport(value); return value })
    const exportDocx = () => runOp(async () => {
      const author = (window.prompt('导出 author（署名）', '合成律师') || '').trim()
      if (!author) return
      const value = await call('/trial/export', { id: run.id, author, expectedRevision: run.revision })
      setExported(value); setNotice('DOCX 已生成：' + value.filename); return value
    })
    const badge = turn => {
      const base = { display: 'inline-block', padding: '1px 6px', borderRadius: 4, fontSize: 12, marginRight: 6 }
      if (turn.kind === 'human') return h('span', { 'data-trial-kind': 'human', style: { ...base, background: '#1f2937', color: '#fff' } }, '人类陈述')
      if (turn.kind === 'assumption') return h('span', { 'data-trial-kind': 'assumption', style: { ...base, background: '#fef3c7', color: '#92400e', border: '1px solid #f59e0b' } }, '模型假设 · 推演估计')
      if (turn.kind === 'cited') return h('a', { 'data-trial-kind': 'cited', href: '#evidence-' + encodeURIComponent(turn.speaker || ''), style: { ...base, background: '#e0f2fe', color: '#075985' } }, '引用原文 · ' + (turn.text || turn.speaker))
      return h('span', { 'data-trial-kind': turn.kind || 'model', style: { ...base, background: '#e5e7eb', color: '#374151' } }, '演练发言')
    }
    const modeStatus = run ? (run.status === 'waiting' ? '等待人工发言' : run.status === 'partial' ? '部分失败（partial）' : run.status === 'completed' ? '已完成' : run.status === 'cancelled' ? '已取消' : '进行中') : ''
    const modeName = { procedure: '一二审阶段', judge: '法官视角', adversarial: '对抗质证', debate: '焦点辩论' }[run?.mode] || run?.mode || ''
    return h('section', { 'aria-label': '模拟庭审演练', 'data-trial-panel': true, style: { lineHeight: 1.6 } },
      h('h3', null, '模拟庭审（四模式）'),
      h('p', { style: { color: color.muted } }, '演练仅为模拟，不是真实庭审笔录或法院认定；等待人工发言时立即停住，回复后只推进一步。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } }, [['procedure', '一二审阶段'], ['judge', '法官视角'], ['adversarial', '对抗质证'], ['debate', '焦点辩论']].map(([key, label]) => h('button', { key, type: 'button', 'data-trial-mode': key, 'aria-pressed': mode === key, onClick: () => setMode(key), disabled: busy, style: mode === key ? primaryControl : control }, label))),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 8 } }, modelSelect('plaintiff', '原告代理人'), modelSelect('defendant', '被告代理人'), modelSelect('judge', '审判长')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 8 } },
        h('label', null, '审级 ', h('select', { 'aria-label': '审级', 'data-trial-level': true, value: level, style: control, onChange: e => setLevel(e.target.value) }, h('option', { value: 'first' }, '一审'), h('option', { value: 'second' }, '二审'))),
        h('label', null, '辩论轮数 ', h('input', { 'aria-label': '辩论轮数', 'data-trial-rounds': true, type: 'number', min: 1, max: 10, value: rounds, style: { ...control, width: 70 }, onChange: e => setRounds(e.target.value) })),
        h('span', { style: { color: color.muted } }, '模式：' + mode)),
      h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
        h('legend', null, '所选证据（从本案 /evidence 列表）'),
        evidence.length ? evidence.map(e => h('label', { key: e.id, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-trial-evidence': e.id, checked: evidenceIds.includes(e.id), onChange: () => toggle(evidenceIds, setEvidenceIds, e.id) }), `${e.name} · ${e.id}${e.hasText === false ? ' · 无正文（质证将被拒）' : ''}`)) : h('p', { style: { color: color.muted } }, '本案暂无证据登记')),
      mode === 'debate' && h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
        h('legend', null, '焦点选择（debate 模式）'),
        focusOptions.map(f => h('label', { key: f, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-trial-focus': f, checked: focusPick.includes(f) || evidenceIds.some(id => f === '证据焦点：' + (evidence.find(e => e.id === id)?.name || '')), onChange: () => toggle(focusPick, setFocusPick, f) }), f)),
        h('input', { 'aria-label': '自定义焦点', 'data-trial-focus-custom': true, placeholder: '自定义焦点，逗号分隔', value: focusInput, style: { ...control, width: '100%', marginTop: 4 }, onChange: e => setFocusInput(e.target.value) })),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' } },
        button('开始演练', start, busy || !Object.values(roleModels).some(Boolean)),
        runs.length > 1 && h('label', null, '历史演练 ', h('select', { 'aria-label': '历史演练', value: run?.id || '', style: control, onChange: e => pickRun(e.target.value) }, runs.map(r => h('option', { key: r.id, value: r.id }, `${r.mode} · ${r.status} · ${new Date(r.updatedAt).toLocaleString()}`))))),
      error && h('p', { role: 'alert', 'data-trial-error': true, style: { color: color.danger } }, error),
      notice && h('p', { role: 'status', 'data-trial-notice': true, style: { color: color.muted } }, notice),
      run && h('section', { 'aria-label': '演练回合列表', 'data-trial-run': run.id },
        h('h4', null, `演练 ${run.id} · ${modeName} · ${modeStatus}`),
        h('p', null, `阶段 ${run.stage} · 第 ${run.round} 轮 · nextRole ${run.nextRole || ''} · r${run.revision}`),
        run.status === 'partial' && h('div', { 'data-trial-partial': true, style: { color: color.danger } },
          h('p', null, '真实 partial：以下角色/回合失败，未整组假成功。'),
          failures.length ? failures.map((f, i) => h('p', { key: i }, `${f.role} · ${f.stage} · 第 ${f.round} 轮 · ${f.code} · ${f.message}`)) : h('p', null, '失败详情缺失'),
          h('p', { 'data-trial-usage': true, style: { color: color.muted } }, 'usage 对账：失败回合不并入成功用量')),
        waitingHint && h('p', { 'data-trial-waiting-note': true, role: 'status', style: { background: '#fef3c7', padding: 6 } }, waitingHint),
        h('div', { style: { marginTop: 8 } },
          turns.map(t => h('div', { key: t.id, 'data-trial-turn': t.seq, style: { padding: '6px 0', borderBottom: '1px solid ' + color.border } },
            badge(t),
            h('span', { style: { color: color.muted, fontSize: 12 } }, `#${t.seq} · ${t.roleLabel} · ${t.stageLabel} · 第 ${t.round} 轮`),
            h('div', { style: { whiteSpace: 'pre-wrap' } }, t.text || '（空）'),
            t.usage && (t.usage.totalTokens || t.usage.promptTokens || t.usage.input) ? h('small', { style: { color: color.muted } }, ' usage ' + JSON.stringify(t.usage)) : null))),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
          h('input', { 'aria-label': '演练发言', 'data-trial-speech': true, value: speech, placeholder: run.waiting ? '等待人工发言，请在此输入' : '仅等待人工发言时可提交', disabled: busy || !run.waiting, style: { ...control, flex: '1 1 300px' }, onChange: e => setSpeech(e.target.value) }),
          button('提交发言', speak, busy || !run.waiting || !speech.trim()),
          button('下一步', advance, busy || ['completed', 'cancelled', 'partial'].includes(run.status)),
          button('取消演练', cancel, busy || ['completed', 'cancelled'].includes(run.status)),
          button('生成报告', makeReport, busy),
          button('导出 DOCX', exportDocx, busy || !run)),
        report && h('section', { 'aria-label': '演练报告', 'data-trial-report': true, style: { marginTop: 8, padding: 10, background: color.card } },
          h('h4', null, `演练报告 · ${report.mode} · ${report.status}${report.partial ? ' · partial' : ''}`),
          h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' } }, report.markdown || '')),
        exported && h('p', { 'data-trial-export': true, role: 'status' }, `DOCX：${exported.filename} · ${exported.path || ''} · ${exported.bytes ?? ''} 字节（docs/review/revisions）`)))
  }

  /* P04-W08（A0366）：案件详情「执行立场」tab——立场三选（申请执行人/被执行人/待确认）、
     委托 partyId 下拉（确认唯一）、开始编排、四阶段与报告（三栏分列、待核黄标、债务人防御立场）、
     换委托人或材料更新后显示已失效（stale）横幅与原因，旧报告只读可查。 */
  function ExecutionStancePanel({ caseId, evidence = [], parties = [], caseRevision, api: call }) {
    const [stance, setStance] = useState('unknown')
    const [partyId, setPartyId] = useState('')
    const [materialIds, setMaterialIds] = useState([])
    const [runs, setRuns] = useState([])
    const [run, setRun] = useState(null)
    const [report, setReport] = useState(null)
    const [staleInfo, setStaleInfo] = useState(null)
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const nameCount = new Map()
    for (const p of parties || []) nameCount.set(p.name, (nameCount.get(p.name) || 0) + 1)
    const duplicateNames = new Set([...nameCount.entries()].filter(([, count]) => count > 1).map(([name]) => name))
    const op = async (fn, ok) => {
      setBusy(true); setError(''); setNotice('')
      try { const value = await fn(); if (ok) setNotice(ok); return value }
      catch (e) {
        setError((e.payload?.code ? e.payload.code + ' · ' : '') + (e.message || '操作未完成'))
        if (e.payload?.stale) setStaleInfo({ stale: true, reasons: e.payload.reasons || [] })
        return null
      } finally { setBusy(false) }
    }
    const loadItem = async id => {
      const item = await call('/exec-inv/item?id=' + encodeURIComponent(id))
      setRun(item.run)
      setStaleInfo(item.stale ? { stale: true, reasons: item.reasons || [] } : null)
      if (item.report) setReport(item.report)
      return item
    }
    const loadRuns = async () => {
      const list = await call('/exec-inv/runs?caseId=' + encodeURIComponent(caseId))
      const items = list.items || []
      setRuns(items)
      if (items[0]) await loadItem(items[0].id)
      return list
    }
    useEffect(() => { loadRuns().catch(e => setError(e.message)) }, [caseId])
    const start = () => op(async () => {
      const value = await call('/exec-inv/stance', { caseId, stance, partyId, partyRevision: caseRevision, ...(materialIds.length ? { materialIds } : {}) })
      setReport(null); setStaleInfo(null)
      await loadItem(value.run.id); await loadRuns()
      return value
    }, '执行立场编排已建立')
    const runOne = phase => op(async () => { const value = await call('/exec-inv/phase', { id: run.id, phase, expectedRevision: run.revision }); await loadItem(run.id); return value })
    const publish = () => op(async () => {
      const value = await call('/exec-inv/publish', { id: run.id, expectedRevision: run.revision })
      await loadItem(run.id)
      if (value.stale) { setStaleInfo({ stale: true, reasons: value.reasons || [] }); if (value.report) setReport(value.report) }
      else { setReport(value.report); setStaleInfo(null) }
      return value
    }, '报告已发布')
    const showReport = () => op(async () => {
      const value = await call('/exec-inv/report?id=' + encodeURIComponent(run.id))
      if (value.report) setReport(value.report)
      setStaleInfo(value.stale ? { stale: true, reasons: value.reasons || [] } : null)
      return value
    })
    const PHASES = [['prompt_asset', '提示资产'], ['objection', '异议'], ['compliance', '合规'], ['settlement', '和解']]
    const phaseView = (phase, label) => {
      const entry = run?.phase?.[phase]
      const nextPhase = PHASES.find(([key]) => !run?.phase?.[key])?.[0]
      const isNext = !entry && nextPhase === phase
      return h('div', { key: phase, 'data-exec-phase': phase, style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('strong', null, label), h('span', { style: { color: color.muted } }, entry?.status || '未执行'),
          isNext && button('运行' + label, () => runOne(phase), busy || run?.stale || run?.status === 'published')),
        entry?.status === 'completed' && h('div', null,
          h('div', null, h('span', { 'data-exec-column': 'materials' }, '引用材料：'), (entry.columns?.materials || []).map((line, i) => h('p', { key: 'm' + i, style: { margin: '2px 0' } }, line))),
          h('div', null, h('span', { 'data-exec-column': 'adjudicated' }, '裁判认定：'), (entry.columns?.adjudicated || []).map((line, i) => h('p', { key: 'a' + i, style: { margin: '2px 0' } }, line))),
          h('div', null, h('span', { 'data-exec-column': 'counsel' }, '律师判断：'), (entry.columns?.counsel || []).map((line, i) => h('p', { key: 'c' + i, style: { margin: '2px 0' } }, line))),
          String(entry.markedText || '').split(/\r?\n/).some(line => line.includes('待核')) && h('p', { 'data-exec-pending': true, style: { background: '#fef3c7', padding: 4 } }, '含未核法条/豁免事项：已逐行标「待核」')),
        entry?.status === 'failed' && h('p', { style: { color: color.danger } }, (entry.error?.code || '') + ' · ' + (entry.error?.message || '')))
    }
    return h('section', { 'aria-label': '执行立场编排', 'data-exec-panel': true, style: { lineHeight: 1.6 } },
      h('h3', null, '执行立场编排'),
      h('p', { style: { color: color.muted } }, '律师显式选定我方是申请执行人还是被执行人并确认唯一委托人 partyId 后才生成；不从原告/被告自动推断，变更后旧结果标失效只读。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('label', null, '立场 ', h('select', { 'aria-label': '执行立场', 'data-exec-stance': true, value: stance, style: control, onChange: e => setStance(e.target.value) },
          h('option', { value: 'creditor' }, '申请执行人（债权人）'), h('option', { value: 'debtor' }, '被执行人（债务人）'), h('option', { value: 'unknown' }, '待确认'))),
        h('label', null, '委托 partyId ', h('select', { 'aria-label': '委托 partyId', 'data-exec-party': true, value: partyId, style: control, onChange: e => setPartyId(e.target.value) },
          h('option', { value: '' }, '请选择（同名需明确选择具体 partyId）'),
          (parties || []).map(p => h('option', { key: p.id, value: p.id }, `${p.name} · ${p.role || ''} · ${p.id}${duplicateNames.has(p.name) ? '（同名多个）' : ''}`)))),
        h('span', { style: { color: color.muted } }, `案件版本 r${caseRevision ?? '?'}`)),
      h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
        h('legend', null, '冻结来源材料（可选）'),
        (evidence || []).map(e => h('label', { key: e.id, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-exec-material': e.id, checked: materialIds.includes(e.id), onChange: () => setMaterialIds(materialIds.includes(e.id) ? materialIds.filter(x => x !== e.id) : [...materialIds, e.id]) }), `${e.name} · ${e.id}`)),
        !(evidence || []).length && h('span', { style: { color: color.muted } }, '本案暂无证据登记')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' } },
        button('开始编排', start, busy || !partyId || !caseRevision),
        runs.length > 1 && h('label', null, '历史编排 ', h('select', { 'aria-label': '历史编排', value: run?.id || '', style: control, onChange: e => op(() => loadItem(e.target.value)) }, runs.map(r => h('option', { key: r.id, value: r.id }, `${r.stance} · ${r.status}${r.stale ? ' · 已失效' : ''}`))))),
      error && h('p', { role: 'alert', 'data-exec-error': true, style: { color: color.danger } }, error),
      notice && h('p', { role: 'status', 'data-exec-notice': true, style: { color: color.muted } }, notice),
      run && h('section', { 'aria-label': '编排阶段', 'data-exec-run': run.id },
        h('h4', null, `编排 ${run.id} · ${run.stance === 'debtor' ? '被执行人（防御立场）' : run.stance === 'creditor' ? '申请执行人（可执行线索）' : '立场待确认'} · ${run.status}${run.stale ? ' · 已失效（stale）' : ''}`),
        run.stance === 'debtor' && h('p', { 'data-exec-defense': true, style: { padding: 6, background: '#fef3c7' } }, '本报告服务防御立场'),
        staleInfo?.stale && h('div', { 'data-exec-stale': true, role: 'alert', style: { color: color.danger, padding: 6, border: '1px solid ' + color.danger } },
          h('strong', null, '已失效（stale）'), h('span', null, '：' + (staleInfo.reasons || []).join('；') + '（旧报告只读可查，不充当前报告）')),
        PHASES.map(([key, label]) => phaseView(key, label)),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
          button('发布报告', publish, busy || run.stale || (['active', 'partial'].includes(run.status) && !PHASES.every(([k]) => run.phase?.[k]?.status === 'completed'))),
          button('查看报告', showReport, busy)),
        report && h('section', { 'aria-label': '执行立场报告', 'data-exec-report': true, 'data-exec-readonly': staleInfo?.stale ? 'true' : 'false', style: { marginTop: 8, padding: 10, background: color.card } },
          h('h4', null, `执行立场报告 · ${report.stanceLabel || report.stance} · ${report.status || ''}${staleInfo?.stale ? ' · 已失效（只读）' : ''}`),
          report.defenseNotice && h('p', { 'data-exec-defense': true }, report.defenseNotice),
          h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' } }, report.markdown || ''))))
  }

  export default { name: 'juscite-cases-client', inject: ['slots'], renderMailTemplatePicker, renderTextBlockInsert, VolumePasswordRow, apply(ctx) {
    // P13-W21：只读页面注册查询（按真实 sidebar.pages 注册表判断入口是否启用，不伪造未注册页面）。
    const hasPage = (key) => typeof ctx.slots?.hasPage === 'function' ? ctx.slots.hasPage(key) === true : false
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-cases-workbench', id: 'cases-workbench', scope: 'application', category: 'cases', order: 10, label: '案件' }, (ownerProps) => h(CaseApplication, { ...ownerProps, hasPage })))
    // P07-W01 笔记空间页（UpstreamDoc 移植入口；收件箱/案件本/自定义本三本 + 富文本 + 双链 + KB 副本）
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-notes', id: 'case-notes', scope: 'application', category: 'cases', order: 45, label: '笔记' }, (ownerProps) => h(NotesRoot, { initialNotebookId: typeof ownerProps?.navigationTarget?.notebookId === 'string' ? ownerProps.navigationTarget.notebookId : undefined })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-leads', id: 'case-leads', scope: 'application', category: 'cases', order: 5, label: '案源空间' }, (ownerProps) => h(LeadApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-consultations', id: 'case-consultations', scope: 'application', category: 'cases', order: 20, label: '法律咨询' }, (ownerProps) => h(ConsultationApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-nonlit', id: 'case-nonlit', scope: 'application', category: 'cases', order: 30, label: '非诉与顾问' }, (ownerProps) => h(NonlitApplication, ownerProps)))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-parties', id: 'case-parties', scope: 'application', category: 'cases', order: 40, label: '当事人' }, (ownerProps) => h(ContactApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'contract-tables', id: 'contract-tables', scope: 'application', category: 'cases', order: 49, label: '合同子表' }, () => h(ContractTablesPanel)))
    ctx.effect(() => ctx.slots.register({ name:'sidebar.pages',key:'case-intake-board',id:'case-intake-board',scope:'application',category:'cases',order:7,label:'接案台账' }, props=>h(IntakeBoard,{...props,api})))
    ctx.effect(() => ctx.slots.register({ name:'sidebar.pages',key:'case-interviews',id:'case-interviews',scope:'application',category:'cases',order:8,label:'协作问卷' }, props=>h(InterviewRunner,{...props,api})))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-mail', id: 'case-mail', scope: 'application', category: 'cases', order: 50, label: '邮件' }, (ownerProps) => h(MailApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-couriers', id: 'case-couriers', scope: 'application', category: 'cases', order: 60, label: '快递寄收' }, (ownerProps) => h(CourierApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-visualization', id: 'case-visualization', scope: 'application', category: 'cases', label: '案件可视化', order: 60 }, (ownerProps) => h(VizLazyPage, ownerProps)))
  } }

  const ddLine={display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,margin:'10px 0'}
  const ddInput=(name,label,rest={})=>h('label',{style:{display:'grid',gap:4}},label,h('input',{name,style:control,...rest}))
  const ddSubmit=(label,busy)=>h('button',{type:'submit',disabled:busy,style:primaryControl},label)
  const ddSelect=(name,items,attrs={})=>h('select',{name,style:control,...attrs},
    items.map(([value,title])=>h('option',{key:value,value},title)))
  const ddForm=submit=>event=>{event.preventDefault();submit(new FormData(event.currentTarget))}

  function DiligencePanel({project}) {
    const [tab,setTab]=useState(''),[data,setData]=useState(null),[busy,setBusy]=useState(false),[note,setNote]=useState('')
    const call=(name,body={})=>api('/nonlit/dd/'+name,{projectId:project.id,requestId:data?.selected?.id,...body})
    async function run(fn) {
      setBusy(true);setNote('')
      try {await fn()} catch(error){setNote(error.message)} finally {setBusy(false)}
    }
    const refresh=async requestId=>setData(await call('requests',{requestId}))
    const change=(action,body={})=>run(async()=>{
      const result=await call(action,body)
      await refresh(result.requestId??data?.selected?.id)
      setNote(action==='vdr'?'发现 '+result.changes.length+' 份新增或换版材料，尚未核读。':'已更新')
    })
    const props={call,run,change,busy,data}
    return h('section',{'aria-label':'材料归类与尽调',style:{padding:'12px 16px',border:'1px solid '+color.border,borderRadius:10,marginTop:18}},
      h('div',{style:ddLine},['电子数据归类','尽调'].map(label=>button(label,()=>run(async()=>{
        setTab(label);await refresh(data?.selected?.id)
      }),busy,{key:label,'aria-pressed':tab===label,style:tab===label?primaryControl:control}))),
      h('p',{role:'status'},busy?'处理中…':note),
      data&&tab==='电子数据归类'&&h(ElectronicClassifyTab,props),
      data&&tab==='尽调'&&h(DueDiligenceTab,{...props,key:data.selected?.id??'new',refresh}))
  }

  function ElectronicClassifyTab({call,run,change,busy,data}) {
    const [sources,setSources]=useState([]),[active,setActive]=useState(null),[page,setPage]=useState(null)
    const [checks,setChecks]=useState([]),[selected,setSelected]=useState([])
    useEffect(()=>{run(async()=>setSources((await call('sources')).sources))},[])
    const load=(source,table,offset=0)=>run(async()=>{
      setActive(source);setPage(null)
      if(source)setPage(await call('rows',{sourceId:source.id,table,expectedRevision:source.revision,offset}))
    })
    const classify=form=>{
      const rows=form.getAll('row').map(number=>({sourceId:active.id,expectedRevision:active.revision,table:page.table,
        originalRowNumber:Number(number),category:form.get('category'),reason:form.get('reason'),purpose:form.get('purpose')}))
      change('classify',{rows})
    }
    const verify=()=>run(async()=>setChecks((await call('verify',{ids:selected})).checks))
    const adopt=()=>{if(window.confirm('确认已人工核对并采纳这些行？将保存行摘录，不改变原件。'))change('adopt',{ids:selected,confirm:true})}
    return h('div',null,
      h('p',null,'仅列本案已登记电子数据。可重复选择同一原行，按不同证明目的分别归类。'),
      ddSelect('source',[['','选择来源'],...sources.map(s=>[s.id,s.fileName+' · r'+s.revision])],
        {'aria-label':'本案电子源',disabled:busy,onChange:e=>load(sources.find(s=>s.id===e.target.value))}),
      page&&h('form',{onSubmit:ddForm(classify)},h('div',{style:ddLine},
        ddSelect('table',page.tables.map(t=>[t.name,t.name]),{value:page.table,disabled:busy,onChange:e=>load(active,e.target.value)}),
        button('上一批行',()=>load(active,page.table,page.offset-50),busy||!page.offset),
        button('下一批行',()=>load(active,page.table,page.nextOffset),busy||page.nextOffset===null)),
        h('div',{style:{maxHeight:220,overflow:'auto'}},page.rows.map(row=>h('label',{key:row.originalRowNumber,style:{display:'block',padding:6}},
          h('input',{type:'checkbox',name:'row',value:row.originalRowNumber}),row.originalRowNumber+' · '+row.values.map(cell=>cell.v===null?'NULL':JSON.stringify(cell.v)).join(' | ')))),
        h('div',{style:ddLine},ddInput('category','归类',{required:true}),ddInput('reason','理由',{required:true}),
          ddInput('purpose','证明目的',{required:true}),ddSubmit('归类所选行',busy))),
      h('div',{style:ddLine},button('生成候选清单',()=>change('generate'),busy),
        button('核对所选来源',verify,busy||!selected.length),button('采纳所选摘录',adopt,busy||!selected.length)),
      h('p',null,'核对仅确认来源与行内容。真实性、合法性和关联性仍待核。'),
      h('div',{style:{overflowX:'auto'}},h('table',null,h('thead',null,h('tr',null,
        ['选择','来源及行位置','原始内容','归类与理由','证明目的','操作者','核对与采纳'].map(label=>h('th',{key:label,style:leadCell},label)))),
        h('tbody',null,data.items.map(row=>h('tr',{key:row.id},
          [h('input',{type:'checkbox',disabled:row.status!=='candidate',checked:selected.includes(row.id),
            onChange:e=>setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id))}),
            row.sourceId+' · r'+row.revision+' · '+row.table+' · '+row.originalRowNumber,
            h('details',null,h('summary',null,'查看原行'),h('pre',null,JSON.stringify(row.values,null,2))),
            row.category+' · '+row.reason,row.purpose,row.actor,
            (checks.find(c=>c.id===row.id)?.state??(row.status==='candidate'?'候选待核':'已归类'))+(row.evidenceId?' · 已采纳':'')]
            .map((value,i)=>h('td',{key:i,style:leadCell},value))))))))
  }

  function DueDiligenceTab({call,run,change,busy,data,refresh}) {
    const [docs,setDocs]=useState([]),[clauses,setClauses]=useState([])
    const [snapshot,setSnapshot]=useState(null)
    const [openIssues,setOpenIssues]=useState([])
    const plan=data.selected?JSON.parse(data.selected.scope_json):{}
    const follow=id=>button('加入本案待办',()=>{
      if (window.confirm('确认将此项加入本案待办？'))change('follow',{id,confirm:true})
    },busy)
    const round=item=>h('form',{style:ddLine,key:(item.id||'new')+item.revision,onSubmit:ddForm(f=>change('round',{
      ...Object.fromEntries(f),receiptIds:f.getAll('receipt'),itemId:item.id,expectedRevision:item.revision??0}))},
      [['requirement','请求要求'],['origin','依据'],['period','期间'],['provider','提供方'],['handover','移交时间'],['proof','交接凭据'],
        ['method','核对方式'],['limits','范围限制'],['note','补页关联或不适用理由']].map(([key,title])=>ddInput(key,title,{key,defaultValue:item[key]})),
      [['condition',['原件待核','空模板','期间不全','内容矛盾','补页','禁止复印']],['coverage',['未提供','部分','已提供','替代材料','不适用','现场查看']],
        ['check',['待核','存疑','已核']]].map(([key,values])=>ddSelect(key,values.map(v=>[v,v]),{key,defaultValue:item[key]})),
      h('details',null,h('summary',null,'关联收件与补页'),data.receipts.map(r=>ddInput('receipt',r.title+' · '+r.material_id+' r'+r.material_revision,
        {type:'checkbox',value:r.id,key:r.id,defaultChecked:item.sources?.some(s=>s.id===r.id)}))),
      ddSubmit(item.id?'记录本次回件':'新增请求行',busy))
    const download=(revision,kind)=>run(async()=>{
      const result=await call('export',{revision,kind})
      const a=document.createElement('a')
      a.download=result.name
      a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0))]))
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    })
    const actions={consent:'同意',shareholder_resolution:'股东决议',board_resolution:'董事会决议',regulatory:'监管',release:'释放',payoff:'清偿',escrow:'托管'}
    const section=(title,...children)=>h('details',{style:{margin:'12px 0'}},h('summary',null,title),...children)
    return h('div',null,
      h('form',{style:ddLine,onSubmit:ddForm(f=>change('save',{...Object.fromEntries(f),threshold:f.get('amount')?Number(f.get('amount')):null}))},
        ddInput('title','请求名称',{required:true}),ddInput('amount','交易金额门槛',{type:'number',min:0,step:'any',defaultValue:plan.threshold}),
        [['structure','交易结构'],['scope','调查范围'],['exceptions','排除范围'],['jurisdiction','法域'],['objective','目标'],['method','方法'],
          ['owner','负责人'],['deadline','时点'],['papers','底稿位置'],['limitations','限制'],['policy','政策及版本'],['asOf','基准日（留空待核）']]
          .map(([key,label])=>ddInput(key,label,{key,type:key==='asOf'?'date':'text',defaultValue:plan[key]})),
        data.selected&&ddInput('copyFrom','沿用本计划另存新版本',{type:'checkbox',value:data.selected.id,defaultChecked:true}),
        ddSubmit('新建尽调请求',busy)),
      data.selected&&h('div',null,
        ddSelect('request',data.requests.map(r=>[r.id,r.title]),{value:data.selected.id,disabled:busy,onChange:e=>run(()=>refresh(e.target.value))}),
        h('p',null,'本机规则已读 '+data.reviewed+' / '+data.total+' 份 · 不可读 '+data.unreadable+' 份 · 人工核对 '+data.receipts.filter(r=>r.verified_status==='confirmed').length+' 份'),
        h('div',{style:ddLine},
          button('查看本案文书',()=>run(async()=>setDocs((await call('documents')).documents)),busy),
          button('扫描本案文书增量',()=>change('vdr'),busy),
          button('本机提取未读问题',()=>change('issues'),busy)),
        h('p',null,'增量仅登记新增或换版材料。规则命中为候选，未命中不代表没有风险。'),
        docs.length>0&&h('form',{onSubmit:ddForm(f=>change('receipt',{materials:docs.filter(d=>f.has(d.id)).map(d=>({
          id:d.id,revision:d.revision,amount:f.get('a'+d.id)?Number(f.get('a'+d.id)):null,exception:f.get('e'+d.id)}))}))},
          docs.map(d=>h('div',{key:d.id,style:ddLine},ddInput(d.id,d.title+' · '+d.id+' · r'+d.revision,{type:'checkbox'}),
            ddInput('a'+d.id,'金额',{type:'number',min:0,step:'any'}),ddInput('e'+d.id,'律师例外'))),ddSubmit('登记所选收件',busy)),
        section('请求覆盖与回件轮次',h('p',null,'仅追索仍缺项目。收件与内容核验分开，清单覆盖不代表尽调完成。'),round({}),
          data.coverage.map(item=>h('details',{key:item.id},h('summary',null,item.requirement+' · '+item.coverage+' · '+item.check+' · r'+item.revision),
            round(item),!['已提供','不适用'].includes(item.coverage)&&follow(item.id),
            data.history.filter(r=>r.id===item.id).map(r=>h('p',{key:r.revision},JSON.stringify(r)))))),
        section('阶段报告与版本对照',
          ['阶段稿','最终稿'].map(stage=>button('保存'+stage,()=>change('report',{stage}),busy,{key:stage})),
          data.reports.map(({revision,stage})=>h('div',{key:revision,style:ddLine},
            button(stage+' r'+revision,()=>run(async()=>setSnapshot(await call('report',{revision}))),busy),
            Object.entries({coverage:'覆盖 XLSX',issues:'问题 MD',supplement:'补件 DOCX',work:'工作 DOCX',workHtml:'工作 HTML',management:'人审管理 DOCX',managementHtml:'人审管理 HTML'})
              .map(([kind,label])=>button(label,()=>download(revision,kind),busy,{key:kind})))),
          snapshot&&h('div',null,h('p',null,'法源 UNKNOWN · 基准日 '+(snapshot.plan.asOf||'待核')+' · 新增 '+snapshot.added.join('、')+' · 移出 '+snapshot.removed.join('、')),
            snapshot.changes.map(({id,change})=>h('details',{key:id},h('summary',null,id+' · '+change),JSON.stringify(snapshot.issues.find(r=>r.id===id)))))),
        section('收件与核验',data.receipts.map(r=>h('form',{key:r.id,style:ddLine,onSubmit:ddForm(f=>change('review',{
          receiptId:r.id,basis:f.get('basis'),confirm:true}))},h('span',null,r.title+' · '+r.material_id+' r'+r.material_revision+' · '+r.read_status+' / '+r.verified_status),
          ddInput('basis','核对原句',{required:true,defaultValue:r.attributes.verification?.basis}),ddSubmit('确认核对',busy||r.read_status!=='reviewed')))),
        section('问题判断与交易引用',
          button('读取本案合同条款',()=>run(async()=>setClauses((await call('clauses')).clauses)),busy),
          data.issues.map(i=>h('details',{key:i.id,onToggle:e=>{
            const opened=e.currentTarget.open
            setOpenIssues(ids=>opened?[...ids,i.id]:ids.filter(id=>id!==i.id))
          }},h('summary',null,i.category+' · '+i.source.id+' · '+i.severity),
            openIssues.includes(i.id)&&h('div',null,
            h('p',null,'材料记载 · '+i.material+' · r'+i.source.revision+' · '+i.source.start+'–'+i.source.end),
            h('p',null,'重大性 · '+JSON.stringify(i.materiality)),
            follow(i.id),
            h('form',{onSubmit:ddForm(f=>change('issues',{...Object.fromEntries(f),issueId:i.id,expectedRevision:i.revision??0,approved:f.has('approved'),actions:f.getAll('action')}))},
              h('div',{style:ddLine},[['management','管理层说明'],['verification','核验结果'],['judgment','律师判断'],['reportRef','报告位置'],['cpRef','交割先决条件编号'],['compensationRef','补偿条款编号'],
                ['cpVersion','先决条件版本'],['compensationVersion','补偿条款版本'],['proposal','建议等级'],['risk','风险'],['impact','影响'],['urgency','时限'],
                ['control','可控性'],['probability','可能性依据'],['handling','处理状态'],['recommendation','建议'],['decision','决策记录'],['limits','限制'],['basis','分级依据']]
                .map(([key,title])=>ddInput(key,title,{key,defaultValue:i[key]}))),
              ddSelect('clauseId',[['','关联本案条款'],...(i.clauseId&&!clauses.length?[[i.clauseId,i.clauseId]]:[]),
                ...clauses.map(c=>[c.id,c.name+' · '+c.clause_key])],{defaultValue:i.clauseId}),
              ddSelect('severity',[['pending','待核'],['red','红'],['yellow','黄'],['green','绿']],{defaultValue:i.severity}),
              h('div',{style:ddLine},Object.entries(actions).map(([key,label])=>ddInput('action',label,{type:'checkbox',key,value:key,defaultChecked:i.actions.includes(key)}))),
              ddInput('approved','人审通过并纳入管理层版',{type:'checkbox',defaultChecked:i.approved}),
              ddSubmit('保存问题与关联',busy)))))),
        section('问题报告与交割清单',
          Object.entries(data.report).map(([category,ids])=>h('div',{key:category},h('h4',null,category),ids.map(id=>{
            const item=data.issues.find(i=>i.id===id)
            return h('p',{key:id},id+' · '+item.source.id+' r'+item.source.revision+' · '+item.material+' · '+(item.judgment||'待核'))
          }))),
          Object.entries(data.links).map(([key,ids])=>h('p',{key},key+' → '+ids.join('、'))),
          data.closing.map(c=>h('p',{key:c.issueId+c.action},actions[c.action]+' · '+c.issueId))),
        section('批量移交与抽检',h('p',null,'仅在本机生成指令包。外部结果请手工导入；逐字命中不能替代律师判断。'),
          h('form',{style:ddLine,onSubmit:ddForm(f=>change('batch',{columns:f.get('columns').split(/[,，]/).map(c=>c.trim())}))},
            ddInput('columns','目标列',{defaultValue:'控制权变更,所有权',required:true}),ddSubmit('冻结收件生成批次',busy)),
          data.batches.map(b=>h('details',{key:b.id},h('summary',null,b.id+' · 总数 '+b.total+' · 已返回 '+b.returned+' · 未返回 '+b.notReturned+' · 未抽检 '+b.unchecked+(b.stale?' · 来源换版':'')),
            h('textarea',{readOnly:true,rows:5,style:{width:'100%'},value:JSON.stringify(b.manifest,null,2),'aria-label':'人工移交指令包'}),
            button('下载人工移交指令包',()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(b.manifest)],{type:'application/json'}));a.download=b.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)},busy),
            button('本机逐格提取',()=>change('import',{batchId:b.id,expectedRevision:b.revision,local:true}),busy||b.stale),
            h('form',{onSubmit:ddForm(f=>{let results;try{results=JSON.parse(f.get('results'))}catch{window.alert('请输入合法 JSON 数组');return}
              change('import',{batchId:b.id,expectedRevision:b.revision,results})})},
              h('textarea',{name:'results',rows:3,placeholder:'粘贴回收 JSON 数组',required:true}),ddSubmit('导入回收结果',busy||b.stale)),
            h('p',null,'未返回行 '+b.missing.map(r=>r.row).join('、')),
            b.results.map(r=>h('form',{key:r.row,style:ddLine,onSubmit:ddForm(f=>change('import',{batchId:b.id,expectedRevision:b.revision,
              sample:[{row:r.row,outcome:f.get('outcome'),reason:f.get('reason')}]}))},
              h('span',null,'第 '+r.row+' 行 · '+JSON.stringify(r.cells)),
              ddSelect('outcome',[['error','错误 · 须扩样'],['pass','本行核对通过']]),ddInput('reason','抽检说明',{required:true}),ddSubmit('记录抽检',busy||b.stale))),
            b.samples.map((sample,k)=>h('p',{key:k},(sample.expand?'需扩样 · ':'已抽检 · ')+JSON.stringify(sample.entries))))))))
  }

  /* P12-W08（A0176/A0085/A0087/A0247）：合同台账页签四面板——
     ContractsTab（列表/新建/编辑/历史）、SupplementaryPanel（补充协议与独立参与方）、
     FolderBindingPanel（目录预览/绑定/仅重试绑定）、ScanSessionPanel（扫描状态机/候选确认）。
     只走本插件既有 api 通道；企业交易合同归 A0022 分域展示，不出现律师费字段语义。 */
  const w08CategoryLabel = { retainer: '律师委托/收费合同', enterprise_trade: '企业交易合同（A0022 域）' }
  const w08StageLabel = { planned: '计划', delivered_file: '交付文件已存', delivered_confirmed: '已人工确认' }
  const w08BlankForm = (caseId) => ({
    id: '', category: 'retainer', title: '', clientId: '', caseId: caseId || '',
    fixedAmount: '', riskRate: '', stages: [{ name: '', status: 'planned', manualConfirm: false, deliveredFile: false }],
    lawFirmOaUrl: '', lawFirmOaCaseNumber: '', lawFirmOaGuid: '',
    documentId: '', documentRevision: '', deferredRoot: '', expectedRevision: null,
  })
  const w08FormOfRow = (row) => ({
    id: row.id, category: row.category, title: row.title, clientId: row.clientId, caseId: row.caseId || '',
    fixedAmount: row.fixedAmount || '', riskRate: row.riskRate || '',
    stages: (row.representationStages || []).map((s) => ({ name: s.name, status: s.status, manualConfirm: s.status === 'delivered_confirmed', deliveredFile: false })),
    lawFirmOaUrl: row.lawFirmOaUrl || '', lawFirmOaCaseNumber: row.lawFirmOaCaseNumber || '', lawFirmOaGuid: row.lawFirmOaGuid || '',
    documentId: row.documentId || '', documentRevision: row.documentRevision ?? '', deferredRoot: '', expectedRevision: row.revision,
  })
  function ContractsTab({ api: requestApi, defaultCaseId, busy: parentBusy } = {}) {
    const call = requestApi || api
    const [rows, setRows] = useState([]), [clients, setClients] = useState([]), [cases, setCases] = useState([])
    const [q, setQ] = useState(''), [category, setCategory] = useState(''), [archived, setArchived] = useState('')
    const [form, setForm] = useState(null), [expanded, setExpanded] = useState(''), [history, setHistory] = useState({})
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    const load = async () => {
      const params = new URLSearchParams()
      if (q.trim()) params.set('q', q.trim())
      if (category) params.set('category', category)
      if (archived) params.set('archived', archived)
      const result = await call('/contracts/retainer' + (params.toString() ? '?' + params.toString() : ''))
      setRows(result.contracts || [])
    }
    useEffect(() => {
      Promise.all([
        call('/clients/profiles?page=1&pageSize=200').then((v) => setClients(v.records || [])).catch(() => {}),
        call('/workbench/cases?page=1&pageSize=50').then((v) => setCases(v.cases || [])).catch(() => {}),
      ])
    }, [])
    useEffect(() => { load().catch((e) => setError(e.message)) }, [q, category, archived])
    const run = async (fn, ok) => {
      setLocalBusy(true); setError(''); setNotice('')
      try { await fn(); if (ok) setNotice(ok); await load() }
      catch (e) {
        if (e.status === 409) setError('操作冲突（409，请刷新核对后重试）：' + e.message)
        else setError(e.message)
        try { await load() } catch { /* ignore */ }
      } finally { setLocalBusy(false) }
    }
    const disabled = parentBusy || localBusy
    const submitForm = (event) => {
      event.preventDefault()
      if (!form) return
      const stages = form.stages.filter((s) => String(s.name || '').trim()).map((s) => ({
        name: s.name.trim(), status: s.status,
        ...(s.status === 'delivered_confirmed' ? { manualConfirm: s.manualConfirm === true } : {}),
        ...(s.deliveredFile ? { deliveredFile: true } : {}),
      }))
      const body = {
        category: form.category, title: form.title, clientId: form.clientId, caseId: form.caseId,
        fixedAmount: form.category === 'retainer' ? form.fixedAmount : '',
        riskRate: form.category === 'retainer' ? form.riskRate : '',
        representationStages: form.category === 'retainer' ? stages : [],
        lawFirmOaUrl: form.category === 'retainer' ? form.lawFirmOaUrl : '',
        lawFirmOaCaseNumber: form.category === 'retainer' ? form.lawFirmOaCaseNumber : '',
        lawFirmOaGuid: form.category === 'retainer' ? form.lawFirmOaGuid : '',
        documentId: form.documentId,
        ...(String(form.documentId).trim() ? { documentRevision: Number(form.documentRevision) } : {}),
        changedBy: '律师',
        manualConfirm: stages.some((s) => s.status === 'delivered_confirmed' && s.manualConfirm === true),
      }
      run(async () => {
        if (form.id) {
          await call('/contracts/retainer/update', { ...body, id: form.id, expectedRevision: form.expectedRevision })
          setNotice('合同已更新（旧版本已入历史）')
        } else {
          if (form.deferredRoot.trim()) body.deferredBinding = { rootPath: form.deferredRoot.trim() }
          const result = await call('/contracts/retainer', body)
          if (result.binding && !result.binding.ok) {
            setNotice('合同已建（' + result.contract.id + '），但绑定失败：' + (result.binding.error?.message || '未知错误') + '；可仅重试绑定，不另造合同/目录')
          } else if (result.binding && result.binding.ok) {
            setNotice('合同已建（' + result.contract.id + '）并绑定目录：' + (result.binding.binding?.rootPath || ''))
          } else setNotice('合同已建：' + result.contract.contractNo + ' · ' + result.contract.id)
        }
        setForm(null)
      })
    }
    const toggleExpand = async (id) => {
      if (expanded === id) { setExpanded(''); return }
      setExpanded(id); setError('')
      try { const v = await call('/contracts/retainer/history?contractId=' + encodeURIComponent(id)); setHistory((h) => ({ ...h, [id]: v.history || [] })) }
      catch (e) { setError(e.message) }
    }
    const updateStage = (index, patch) => setForm((f) => ({ ...f, stages: f.stages.map((s, i) => i === index ? { ...s, ...patch } : s) }))
    return h('section', { 'data-contracts-tab': true, style: { padding: '8px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '合同台账（律师委托/收费合同 · 企业交易合同 A0022 分域）'),
      h('p', { style: { color: color.muted } }, '律师委托/收费合同登记固定费、风险比例、代理阶段与律所 OA 字段并发号留历史；企业交易合同归 A0022 域，不混用律师费字段；合同可挂补充协议、绑定目录并扫描入卷。'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('input', { 'aria-label': '合同搜索', placeholder: '搜索编号/标题/客户/OA 案号', value: q, onChange: (e) => setQ(e.target.value), style: control }),
        h('select', { 'aria-label': '合同类别筛选', value: category, onChange: (e) => setCategory(e.target.value), style: control },
          [['', '全部类别'], ['retainer', '律师委托/收费合同'], ['enterprise_trade', '企业交易合同（A0022）']].map(([v, t]) => h('option', { key: v, value: v }, t))),
        h('select', { 'aria-label': '归档筛选', value: archived, onChange: (e) => setArchived(e.target.value), style: control },
          [['', '全部归档状态'], ['0', '未归档'], ['1', '已归档']].map(([v, t]) => h('option', { key: v, value: v }, t))),
        button('新建合同', () => { setForm(w08BlankForm(defaultCaseId)); setError(''); setNotice('') }, disabled),
        button('刷新', () => run(() => Promise.resolve()), disabled)),
      form && h('form', { 'data-contract-form': true, onSubmit: submitForm, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginBottom: 12 } },
        h('h4', { style: { margin: '0 0 8px' } }, form.id ? '编辑合同 ' + form.id : '新建合同'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
          h('input', { 'aria-label': '合同标题', placeholder: '合同标题', required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }), style: control }),
          h('select', { 'aria-label': '合同类别', value: form.category, onChange: (e) => setForm({ ...form, category: e.target.value }), style: control },
            [['retainer', '律师委托/收费合同（retainer）'], ['enterprise_trade', '企业交易合同（A0022 域）']].map(([v, t]) => h('option', { key: v, value: v }, t))),
          h('select', { 'aria-label': '委托客户', required: true, value: form.clientId, onChange: (e) => setForm({ ...form, clientId: e.target.value }), style: control },
            [['', '选择客户'], ...clients.map((c) => [c.id, c.name])].map(([v, t]) => h('option', { key: v, value: v }, t))),
          h('select', { 'aria-label': '关联案件（可空）', value: form.caseId, onChange: (e) => setForm({ ...form, caseId: e.target.value }), style: control },
            [['', '不关联案件'], ...cases.map((c) => [c.id, c.title || c.id])].map(([v, t]) => h('option', { key: v, value: v }, t)))),
        form.category === 'enterprise_trade'
          ? h('p', { 'data-contract-domain-note': 'enterprise_trade', style: { color: color.muted } }, '企业交易合同归 A0022 交易义务域：律师费/风险比例/代理阶段/律所 OA 字段不适用并保持为空，仅共享事项与文书稳定 ID。')
          : h('div', null,
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 } },
              h('input', { 'aria-label': '固定费 fixed_amount', placeholder: '固定费（十进制字符串，如 12000.00）', value: form.fixedAmount, onChange: (e) => setForm({ ...form, fixedAmount: e.target.value }), style: control }),
              h('input', { 'aria-label': '风险比例 risk_rate', placeholder: '风险比例（如 0.15）', value: form.riskRate, onChange: (e) => setForm({ ...form, riskRate: e.target.value }), style: control }),
              h('input', { 'aria-label': '律所 OA URL', placeholder: '律所 OA URL', value: form.lawFirmOaUrl, onChange: (e) => setForm({ ...form, lawFirmOaUrl: e.target.value }), style: control }),
              h('input', { 'aria-label': '律所 OA 案号', placeholder: '律所 OA 案号', value: form.lawFirmOaCaseNumber, onChange: (e) => setForm({ ...form, lawFirmOaCaseNumber: e.target.value }), style: control }),
              h('input', { 'aria-label': '律所 OA GUID', placeholder: '律所 OA GUID', value: form.lawFirmOaGuid, onChange: (e) => setForm({ ...form, lawFirmOaGuid: e.target.value }), style: control })),
            h('div', { 'data-contract-stages': true, style: { marginTop: 8 } },
              h('strong', null, '代理阶段 representation_stages（delivered_confirmed 必须人工点确认；有交付文件只落 delivered_file）'),
              form.stages.map((stage, index) => h('div', { key: index, style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' } },
                h('input', { 'aria-label': '阶段名称', placeholder: '阶段名称', value: stage.name, onChange: (e) => updateStage(index, { name: e.target.value }), style: control }),
                h('select', { 'aria-label': '阶段状态', value: stage.status, onChange: (e) => updateStage(index, { status: e.target.value }), style: control },
                  Object.entries(w08StageLabel).map(([v, t]) => h('option', { key: v, value: v }, t))),
                h('label', null, h('input', { type: 'checkbox', checked: stage.deliveredFile === true, onChange: (e) => updateStage(index, { deliveredFile: e.target.checked }) }), '有交付文件'),
                stage.status === 'delivered_confirmed' && h('label', null, h('input', { type: 'checkbox', checked: stage.manualConfirm === true, onChange: (e) => updateStage(index, { manualConfirm: e.target.checked }) }), '人工确认'),
                button('移除', () => setForm({ ...form, stages: form.stages.filter((_, i) => i !== index) }), disabled))),
              button('添加阶段', () => setForm({ ...form, stages: [...form.stages, { name: '', status: 'planned', manualConfirm: false, deliveredFile: false }] }), disabled))),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 } },
          h('input', { 'aria-label': '关联文书 documentId', placeholder: '关联 docs 文书 ID（只填引用）', value: form.documentId, onChange: (e) => setForm({ ...form, documentId: e.target.value }), style: control }),
          h('input', { 'aria-label': '关联文书版本', placeholder: '文书版本 revision', value: form.documentRevision, onChange: (e) => setForm({ ...form, documentRevision: e.target.value }), style: control }),
          !form.id && h('input', { 'aria-label': '新建后绑定目录', placeholder: '新建后绑定目录（可选，延迟绑定）', value: form.deferredRoot, onChange: (e) => setForm({ ...form, deferredRoot: e.target.value }), style: control })),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
          h('button', { type: 'submit', disabled: disabled, style: primaryControl }, form.id ? '保存修改（带 expectedRevision）' : '创建合同'),
          button('取消', () => setForm(null), disabled))),
      h('div', { style: { overflowX: 'auto' } }, h('table', { 'data-contracts-table': true },
        h('thead', null, h('tr', null, ['编号', '标题', '类别/分域', '客户', '关联案件', '收费与代理阶段', '操作'].map((label) => h('th', { key: label, style: leadCell }, label)))),
        h('tbody', null, rows.length === 0 ? h('tr', null, h('td', { colSpan: 7, style: { padding: 8, color: color.muted } }, '暂无合同。')) :
          rows.flatMap((row) => {
            const main = h('tr', { key: row.id, 'data-contract-row': row.id, 'data-contract-category': row.category },
              h('td', { style: leadCell }, row.contractNo + (row.archived ? ' · 已归档' : '')),
              h('td', { style: leadCell }, row.title),
              h('td', { style: leadCell }, w08CategoryLabel[row.category] || row.category),
              h('td', { style: leadCell }, row.clientName || row.clientId),
              h('td', { style: leadCell }, row.caseId || '未关联'),
              h('td', { style: leadCell, 'data-contract-fee-domain': row.category === 'retainer' ? 'lawyer_retainer' : 'enterprise_trade_a0022' },
                row.category === 'retainer'
                  ? `固定费 ${row.fixedAmount || '未填'} · 风险比例 ${row.riskRate || '未填'} · 阶段 ${(row.representationStages || []).map((s) => s.name + '(' + (w08StageLabel[s.status] || s.status) + ')').join('、') || '无'}`
                  : 'A0022 企业交易域 · 律师费/风险比例/代理阶段不适用（字段留空）'),
              h('td', { style: leadCell },
                button('展开明细', () => toggleExpand(row.id), disabled, { 'data-contract-expand': row.id }),
                button('编辑', () => { setForm(w08FormOfRow(row)); setError(''); setNotice('') }, disabled),
                button('删除', () => run(() => call('/contracts/retainer/delete', { id: row.id, expectedRevision: row.revision }), '合同已删除'), disabled, { 'data-contract-delete': row.id })))
            if (expanded !== row.id) return [main]
            const detail = h('tr', { key: row.id + '-detail', 'data-contract-detail': row.id },
              h('td', { colSpan: 7, style: { padding: 10, borderBottom: `1px solid ${color.border}` } },
                h('p', null, '主合同参与方（独立于补充协议参与方）：' + ((row.parties || []).map((p) => p.role + ':' + p.name).join('、') || '无')),
                h('div', { 'data-contract-history': row.id },
                  h('strong', null, '变更历史 contract_history'),
                  ((history[row.id] || []).length === 0 ? h('p', { style: { color: color.muted } }, '暂无历史。') :
                    h('ul', null, (history[row.id] || []).map((hrow) => h('li', { key: hrow.id, style: { marginBottom: 6 } },
                      `${new Date(hrow.createdAt).toLocaleString()} · ${hrow.changedBy} · 旧风险比例 ${hrow.before?.riskRate ?? ''} / 旧固定费 ${hrow.before?.fixedAmount ?? ''} / 旧阶段 ${JSON.stringify(hrow.before?.representationStages || [])} → 新风险比例 ${hrow.after?.riskRate ?? ''} / 新固定费 ${hrow.after?.fixedAmount ?? ''} / 新阶段 ${JSON.stringify(hrow.after?.representationStages || [])}`))))),
                h(SupplementaryPanel, { contract: row, api: requestApi, onChanged: () => load(), busy: disabled }),
                h(FolderBindingPanel, { contract: row, api: requestApi, onChanged: () => load(), busy: disabled })))
            return [main, detail]
          })))))
  }
  function SupplementaryPanel({ contract, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [agreements, setAgreements] = useState([]), [clients, setClients] = useState([])
    const [form, setForm] = useState({ name: '', documentId: '', documentRevision: '', parties: [{ clientId: '', role: 'CLIENT', name: '' }] })
    const [editing, setEditing] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    const load = async () => {
      const v = await call('/contracts/retainer/supplementary?contractId=' + encodeURIComponent(contract.id))
      setAgreements(v.agreements || [])
    }
    useEffect(() => {
      load().catch((e) => setError(e.message))
      call('/clients/profiles?page=1&pageSize=200').then((v) => setClients(v.records || [])).catch(() => {})
    }, [contract.id])
    const disabled = busy || localBusy
    const blankParties = () => [{ clientId: '', role: 'CLIENT', name: '' }]
    const submit = async (event) => {
      event.preventDefault()
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const parties = form.parties.filter((p) => p.clientId || p.name.trim() || p.role.trim())
          .map((p) => ({ clientId: p.clientId || undefined, role: p.role, name: p.name.trim() || undefined }))
        const body = {
          name: form.name, documentId: form.documentId,
          ...(String(form.documentId).trim() ? { documentRevision: Number(form.documentRevision) } : {}),
          parties,
        }
        if (editing) await call('/contracts/retainer/supplementary/update', { ...body, id: editing.id, expectedRevision: editing.revision })
        else await call('/contracts/retainer/supplementary/create', { ...body, contractId: contract.id, expectedRevision: contract.revision })
        setNotice(editing ? '补充协议已更新（主合同/客户未动）' : '补充协议已创建（独立参与方；主合同未动）')
        setEditing(null); setForm({ name: '', documentId: '', documentRevision: '', parties: blankParties() })
        await load(); if (onChanged) await onChanged()
      } catch (e) {
        setError('补充协议整批未保存：' + e.message); await load()
      } finally { setLocalBusy(false) }
    }
    const editOf = (row) => {
      setEditing(row)
      setForm({ name: row.name, documentId: row.documentId || '', documentRevision: row.documentRevision ?? '',
        parties: (row.parties || []).map((p) => ({ clientId: p.clientId || '', role: p.role, name: p.name })) })
      setError(''); setNotice('')
    }
    const remove = (row) => {
      setLocalBusy(true); setError(''); setNotice('')
      Promise.resolve(call('/contracts/retainer/supplementary/delete', { id: row.id, expectedRevision: row.revision }))
        .then(async () => { setNotice('补充协议已删除（主合同/客户未动）'); await load(); if (onChanged) await onChanged() })
        .catch((e) => setError('删除补充协议失败：' + e.message)).finally(() => setLocalBusy(false))
    }
    return h('section', { 'data-supplementary-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '补充协议（独立参与方；不覆盖主合同当事人）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      agreements.length === 0 ? h('p', { style: { color: color.muted } }, '暂无补充协议。') :
        h('ul', null, agreements.map((row) => h('li', { key: row.id, 'data-supplementary-row': row.id, style: { marginBottom: 6 } },
          `${row.name || '（空名）'} · r${row.revision} · 参与方：${(row.parties || []).map((p) => p.role + ':' + p.name).join('、') || '无'} `,
          button('编辑', () => editOf(row), disabled),
          button('删除', () => remove(row), disabled)))),
      h('form', { 'data-supplementary-form': true, onSubmit: submit, style: { marginTop: 8 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
          h('input', { 'aria-label': '补充协议名称（可空）', placeholder: '名称（可空；非空同合同唯一）', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }), style: control }),
          h('input', { 'aria-label': '补充协议正文 documentId', placeholder: '正文 docs 文书 ID', value: form.documentId, onChange: (e) => setForm({ ...form, documentId: e.target.value }), style: control }),
          h('input', { 'aria-label': '补充协议正文版本', placeholder: '文书版本 revision', value: form.documentRevision, onChange: (e) => setForm({ ...form, documentRevision: e.target.value }), style: control })),
        h('div', { 'data-supplementary-parties': true },
          form.parties.map((party, index) => h('div', { key: index, style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' } },
            h('select', { 'aria-label': '参与方客户主体', value: party.clientId, style: control,
              onChange: (e) => { const next = form.parties.map((p, i) => i === index ? { ...p, clientId: e.target.value } : p); setForm({ ...form, parties: next }) } },
              [['', '案件主体（可选）'], ...clients.map((c) => [c.id, c.name])].map(([v, t]) => h('option', { key: v, value: v }, t))),
            h('input', { 'aria-label': '参与方角色', placeholder: '角色（如 CLIENT）', value: party.role, style: control,
              onChange: (e) => { const next = form.parties.map((p, i) => i === index ? { ...p, role: e.target.value } : p); setForm({ ...form, parties: next }) } }),
            h('input', { 'aria-label': '参与方姓名', placeholder: '名称（留空取客户名）', value: party.name, style: control,
              onChange: (e) => { const next = form.parties.map((p, i) => i === index ? { ...p, name: e.target.value } : p); setForm({ ...form, parties: next }) } }),
            button('移除', () => setForm({ ...form, parties: form.parties.filter((_, i) => i !== index) }), disabled))),
          button('添加独立参与方', () => setForm({ ...form, parties: [...form.parties, { clientId: '', role: 'THIRD_PARTY', name: '' }] }), disabled)),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
          h('button', { type: 'submit', disabled: disabled, style: primaryControl }, editing ? '保存补充协议修改' : '新建补充协议'),
          editing && button('取消编辑', () => { setEditing(null); setForm({ name: '', documentId: '', documentRevision: '', parties: blankParties() }) }, disabled))))
  }
  function FolderBindingPanel({ contract, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [selectedId, setSelectedId] = useState(contract.id)
    const [rootPath, setRootPath] = useState(contract.binding?.rootPath || '')
    const [preview, setPreview] = useState(null), [binding, setBinding] = useState(contract.binding || null)
    const [bindingError, setBindingError] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => {
      setSelectedId(contract.id); setBinding(contract.binding || null)
      setRootPath(contract.binding?.rootPath || '')
    }, [contract.id, contract.binding?.rootPath])
    const disabled = busy || localBusy
    const doPreview = async (event) => {
      event?.preventDefault?.()
      setLocalBusy(true); setError(''); setNotice(''); setPreview(null); setBindingError(null)
      try {
        const v = await call('/folders/contract-binding/preview', { contractId: selectedId, rootPath })
        setPreview(v)
        if (v.state === 'already_bound') setBinding(v.binding)
      } catch (e) {
        setError('预览拒绝：' + e.message)
        setPreview({ error: e.message, code: e.payload?.code, occupiedBy: e.payload?.occupiedBy, candidates: e.payload?.candidates || [] })
      } finally { setLocalBusy(false) }
    }
    const doBind = async () => {
      setLocalBusy(true); setError(''); setNotice(''); setBindingError(null)
      try {
        const v = await call('/folders/contract-binding/bind', { contractId: selectedId, rootPath, expectedCategory: preview?.category || contract.category })
        setBinding(v.binding); setRootPath(v.binding.rootPath)
        setNotice('目录已绑定：' + v.binding.rootPath)
        if (onChanged) await onChanged()
      } catch (e) {
        setBindingError({ message: e.message, code: e.payload?.code || e.code || '' })
        setError('绑定失败（合同仍在：' + contract.id + '）：' + e.message)
      } finally { setLocalBusy(false) }
    }
    const candidates = preview?.candidates?.length ? preview.candidates : []
    return h('section', { 'data-folder-binding-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '合同文件夹绑定'),
      binding && h('p', { 'data-folder-binding-bound': binding.rootPath }, '已绑定目录：' + binding.rootPath + ' · ' + binding.bindingStatus + ' · ' + binding.id),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('form', { onSubmit: doPreview, style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('input', { 'aria-label': '绑定目录路径', placeholder: '案件根内目录（绝对或相对，不得含 ..）', value: rootPath, onChange: (e) => setRootPath(e.target.value), style: { ...control, flex: '1 1 240px' } }),
        h('button', { type: 'submit', disabled: disabled || !rootPath.trim(), style: control }, '预览绑定'),
        button('绑定此目录', doBind, disabled || !rootPath.trim(), { 'data-folder-binding-bind': contract.id })),
      candidates.length > 0 && h('div', { 'data-binding-candidates': true, style: { marginTop: 6 } },
        h('span', { style: { color: color.muted } }, '候选合同（同名可分辨，律师可改选）：'),
        candidates.map((c) => h('div', { key: c.contractId, 'data-binding-candidate': c.contractId, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } },
          h('span', null, (c.contractId === selectedId ? '当前：' : '候选：') + c.title + ' · ' + c.contractNo + ' · ' + c.contractId),
          c.contractId !== selectedId && button('改选此合同', () => { setSelectedId(c.contractId); setPreview(null); setNotice('已改选候选合同 ' + c.contractNo + '；请重新预览绑定。') }, disabled)))),
      preview?.error && h('div', { 'data-binding-rejected': preview.code || 'error' },
        h('p', { style: { color: color.danger } }, '拒绝原因：' + preview.error),
        preview.occupiedBy && h('p', null, '占用合同：' + preview.occupiedBy.title + ' · ' + preview.occupiedBy.contractNo + ' · ' + preview.occupiedBy.contractId)),
      bindingError && h('div', { 'data-binding-retry-block': true },
        button('仅重试绑定（不另造合同/目录）', doBind, disabled, { 'data-binding-retry': contract.id })),
      binding && binding.rootPath && h(ScanSessionPanel, { contract, rootPath: binding.rootPath, api: requestApi, busy: disabled }))
  }
  function ScanSessionPanel({ contract, rootPath, api: requestApi, busy }) {
    const call = requestApi || api
    const [session, setSession] = useState(null), [selected, setSelected] = useState([])
    const [root, setRoot] = useState(rootPath || ''), [scope, setScope] = useState('all')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => { setRoot(rootPath || '') }, [rootPath])
    const disabled = busy || localBusy
    const statusLabels = { pending: '待扫描', running: '扫描中', classifying: '归类中', completed: '已完成', staged: '暂存待确认', failed: '失败' }
    const start = async (defer = false) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const v = await call('/folders/scan/start', { ownerType: 'contract', ownerId: contract.id, root, scope: scope.trim() || 'all', ...(defer ? { defer: true } : {}) })
        setSession(v.session); setSelected([])
        setNotice((v.reused ? '已复用活动扫描会话 ' : '扫描会话已创建 ') + v.session.id + ' · ' + (statusLabels[v.session.status] || v.session.status))
      } catch (e) { setError(e.message) } finally { setLocalBusy(false) }
    }
    const refresh = async () => {
      if (!session) return
      try { const v = await call('/folders/scan?id=' + encodeURIComponent(session.id)); setSession(v.session) } catch (e) { setError(e.message) }
    }
    const confirm = async () => {
      if (!session) return
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const ids = selected.length ? selected : (session.candidates || []).filter((c) => c.status !== 'imported').map((c) => c.id)
        const v = await call('/folders/scan/confirm', { sessionId: session.id, ids })
        setSession(v.session); setSelected([])
        setNotice('确认入卷：新增 ' + v.added + ' 件，跳过 ' + (v.skipped?.length || 0) + ' 件')
      } catch (e) {
        setError('确认失败（整批已回滚，无半批正式材料）：' + e.message)
        await refresh()
      } finally { setLocalBusy(false) }
    }
    return h('section', { 'data-scan-session-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '目录自动捕获（扫描会话）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('input', { 'aria-label': '扫描目录', value: root, onChange: (e) => setRoot(e.target.value), style: { ...control, flex: '1 1 200px' } }),
        h('input', { 'aria-label': '扫描 scope', placeholder: 'scope（默认 all）', value: scope, onChange: (e) => setScope(e.target.value), style: control }),
        button('启动扫描', () => start(false), disabled || !root.trim(), { 'data-scan-start': contract.id }),
        button('刷新会话', refresh, disabled || !session)),
      session && h('div', { 'data-scan-session': session.id },
        h('p', { 'data-scan-status': session.status },
          '状态：' + (statusLabels[session.status] || session.status) + '（' + session.status + '） · 进度 ' + session.progress + '%' +
          (session.status === 'completed' && session.progress < 100 ? '（无 OCR 后处理时封顶 99）' : '')),
        session.error && h('p', { 'data-scan-error': true, role: 'alert', style: { color: color.danger } }, '错误：' + session.error),
        session.recognition?.filesScanned !== undefined && h('p', { style: { color: color.muted } },
          `扫描 ${session.recognition.filesScanned} 文件 · 新候选 ${session.recognition.newCandidates} · 已入卷跳过 ${session.recognition.alreadyImported} · OCR ${session.recognition.ocrConfigured ? '已配置' : '未配置'} · 后处理 ${session.recognition.postprocess || 'skipped'}`),
        (session.candidates || []).length > 0 && h('div', { 'data-scan-candidates': true },
          (session.candidates || []).map((candidate) => h('label', { key: candidate.id, style: { display: 'block', padding: '3px 0' } },
            h('input', { type: 'checkbox', disabled: disabled || candidate.status === 'imported', checked: selected.includes(candidate.id) || candidate.status === 'imported',
              onChange: (e) => setSelected(e.target.checked ? [...selected, candidate.id] : selected.filter((id) => id !== candidate.id)) }),
            candidate.name + ' · ' + candidate.size + 'B · ' + (candidate.status === 'imported' ? '已入卷' + (candidate.evidenceId ? ' ' + candidate.evidenceId : '') : '待确认')))),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
          (session.status === 'staged' || session.status === 'completed') && button('确认入卷', confirm, disabled, { 'data-scan-confirm': session.id }),
          session.status === 'failed' && button('重扫', () => start(false), disabled, { 'data-scan-rescan': session.id }))))
  }
  function ArchivePanel({ contractId, domain = 'retainer', api: requestApi }) {
    const call = requestApi || api
    const [matrix, setMatrix] = useState(null), [compact, setCompact] = useState(false)
    const [derivatives, setDerivatives] = useState([]), [staging, setStaging] = useState(null)
    const [candidates, setCandidates] = useState([]), [scanPath, setScanPath] = useState(''), [evidenceId, setEvidenceId] = useState('')
    const [ruleText, setRuleText] = useState(''), [sourceVersion, setSourceVersion] = useState('v1')
    const [reasons, setReasons] = useState({})
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const refresh = async (nextCompact = compact) => {
      if (!contractId) return
      const [m, d, s] = await Promise.all([
        call(`/archive/matrix?ownerType=contract&ownerId=${encodeURIComponent(contractId)}&domain=${encodeURIComponent(domain)}&compact=${nextCompact ? 1 : 0}`),
        call(`/archive/derivatives?ownerType=contract&ownerId=${encodeURIComponent(contractId)}`),
        call(`/archive/staging?ownerType=contract&ownerId=${encodeURIComponent(contractId)}`),
      ])
      setMatrix(m); setDerivatives(d.derivatives || []); setStaging(s.staging || null)
    }
    useEffect(() => { refresh().catch((e) => setError(e.message)) }, [contractId, domain])
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const saveRules = () => run(async () => {
      const required = ruleText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((key) => ({ key, label: key, basis: key }))
      await call('/archive/rules/save', { domain, sourceVersion: sourceVersion.trim() || 'v1', required })
      setNotice('归档清单规则已保存'); await refresh()
    })
    const scanCards = () => run(async () => {
      const res = await call('/archive/supervision/scan', { evidenceId: evidenceId.trim(), path: scanPath.trim() })
      setCandidates(res.candidates || []); setNotice('监督卡候选扫描完成（仅作候选，原件未改）')
    })
    const decideCandidate = (c, ignore) => run(async () => {
      const res = await call('/archive/supervision/confirm', { evidenceId: c.evidenceId, pageNo: c.pageNo, confirmedBy: ignore ? '' : '当前律师', ignore })
      setCandidates((prev) => prev.map((x) => x.pageNo === c.pageNo && x.evidenceId === c.evidenceId ? { ...x, status: res.status } : x))
      setNotice(ignore ? `第 ${c.pageNo} 页已忽略` : `第 ${c.pageNo} 页已确认提取（原件未改）`)
    })
    const makeA4 = () => run(async () => {
      await call('/archive/derivatives/a4', { ownerType: 'contract', ownerId: contractId, sourceEvidenceId: evidenceId.trim(), path: scanPath.trim() })
      setNotice('已生成 A4 等比缩放衍生件'); await refresh()
    })
    const combineAll = () => run(async () => {
      const files = scanPath.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      await call('/archive/derivatives/combine', { ownerType: 'contract', ownerId: contractId, sourceEvidenceId: evidenceId.trim(), files })
      setNotice('已生成合订衍生件'); await refresh()
    })
    const publish = () => run(async () => {
      const res = await call('/archive/staging/publish', { ownerType: 'contract', ownerId: contractId })
      setStaging(res); setNotice(`发布状态：${res.state}${res.state === 'partial' ? '（存在失败产物，旧正式产物仍可读）' : ''}`)
    })
    const archiveMissing = (requiredKey) => run(async () => {
      const stateReason = String(reasons[requiredKey] || '').trim()
      await call('/archive/matrix/archive-missing', { ownerType: 'contract', ownerId: contractId, requiredKey, stateReason })
      setNotice('缺件已带理由归档（不自动结案）'); await refresh()
    })
    return h('section', { 'data-archive-panel': contractId || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '合同归档材料（retainer）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
        button(compact ? '切换完整视图' : '切换精简视图（分母不变）', () => { const next = !compact; setCompact(next); refresh(next).catch((e) => setError(e.message)) }, busy),
        matrix && h('span', { 'data-archive-denominator': matrix.denominator }, `分母 ${matrix.denominator} 项 · 缺件 ${matrix.missingCount} 项 · ${matrix.ready ? '可归档' : '未齐备'}${matrix.templateMissing ? '（模板未配置）' : ''}`)),
      matrix && h('table', { 'aria-label': '归档缺件矩阵', style: { width: '100%', borderCollapse: 'collapse', marginBottom: 8 } },
        h('thead', null, h('tr', null, ['项目', '状态', '依据', '衍生件', '带理由归档'].map((t) => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, (matrix.rows || []).map((row) => h('tr', { key: row.required_key },
          h('td', { style: leadCell }, row.required_key),
          h('td', { style: leadCell }, row.state),
          h('td', { style: leadCell }, row.basis || ''),
          h('td', { style: leadCell }, row.derived_id || '—'),
          h('td', { style: leadCell },
            h('input', { 'aria-label': `归档理由 ${row.required_key}`, placeholder: '缺件理由', value: reasons[row.required_key] || '', onChange: (e) => setReasons({ ...reasons, [row.required_key]: e.target.value }), style: { ...control, width: 120, marginRight: 4 } }),
            button('带理由归档', () => archiveMissing(row.required_key), busy)))))),
      h('div', { style: { marginBottom: 8 } },
        h('input', { 'aria-label': '规则来源版本', value: sourceVersion, onChange: (e) => setSourceVersion(e.target.value), style: { ...control, width: 100, marginRight: 6 } }),
        h('textarea', { 'aria-label': '规则清单项', placeholder: '每行一条 required 依据', value: ruleText, onChange: (e) => setRuleText(e.target.value), style: { ...control, width: 260, verticalAlign: 'middle', marginRight: 6 } }),
        button('保存规则', saveRules, busy || !ruleText.trim())),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { 'aria-label': '证据 ID', placeholder: 'evidenceId', value: evidenceId, onChange: (e) => setEvidenceId(e.target.value), style: control }),
        h('input', { 'aria-label': '源 PDF 路径', placeholder: 'PDF 路径（合订每行一份）', value: scanPath, onChange: (e) => setScanPath(e.target.value), style: { ...control, minWidth: 220 } }),
        button('扫描监督卡候选', scanCards, busy || !evidenceId.trim() || !scanPath.trim()),
        button('生成 A4 衍生件', makeA4, busy || !evidenceId.trim() || !scanPath.trim()),
        button('合订', combineAll, busy || !evidenceId.trim() || !scanPath.trim()),
        button('发布', publish, busy)),
      candidates.length > 0 && h('ul', { 'data-supervision-candidates': true },
        candidates.map((c) => h('li', { key: `${c.evidenceId}-${c.pageNo}` },
          `第 ${c.pageNo} 页 · 关键词「${c.keyword}」 · ${c.status} · ${c.excerpt || ''} `,
          button('确认', () => decideCandidate(c, false), busy || c.status === 'confirmed'), ' ',
          button('忽略', () => decideCandidate(c, true), busy || c.status === 'ignored')))),
      derivatives.length > 0 && h('ul', { 'data-archive-derivatives': true },
        derivatives.map((d) => h('li', { key: d.id }, `${d.fileName} · ${d.kind} · 源 ${d.sourceEvidenceId}@r${d.sourceRevision} · 页映射 ${d.pageMap?.length || 0} 页`))),
      staging && h('div', { 'data-archive-staging': staging.state },
        h('p', null, `发布状态：${staging.state}${staging.state === 'partial' ? '（存在失败，旧正式产物仍可读）' : ''}`),
        h('ul', null, (staging.results || []).map((r, i) => h('li', { key: r.id || i }, `${r.fileName || r.id}：${r.status}${r.error ? ' · ' + r.error : ''}`)))))
  }
  function ClosingPanel({ contractId, api: requestApi }) {
    const call = requestApi || api
    const [data, setData] = useState(null)
    const [form, setForm] = useState({ actionType: 'consent', sourceKind: 'pa', sourceRef: '', title: '', category: 'Third-party consents', blocking: false, dueOn: '', estimateDays: '' })
    const [evidenceNote, setEvidenceNote] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const refresh = async () => {
      if (!contractId) return
      setData(await call(`/closing?contractId=${encodeURIComponent(contractId)}`))
    }
    useEffect(() => { refresh().catch((e) => setError(e.message)) }, [contractId])
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const addItem = (e) => {
      e.preventDefault()
      run(async () => {
        await call('/closing/upsert', { contractId, ...form, estimateDays: form.estimateDays === '' ? null : Number(form.estimateDays) })
        setForm({ ...form, sourceRef: '', title: '' }); setNotice('已写入交割清单'); await refresh()
      })
    }
    const setStatus = (item, status) => run(async () => {
      await call('/closing/status', { id: item.id, expectedRevision: item.revision, status, evidence: evidenceNote.trim() ? { note: evidenceNote.trim() } : undefined })
      setNotice(`已更新状态为 ${status}`); await refresh()
    })
    return h('section', { 'data-closing-panel': contractId || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '交割清单驱动（CP / 交付 / 先行义务）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      data && h('p', { 'data-closing-ready': String(data.ready) },
        data.ready ? '交割清单：已全部满足/豁免（最终放款/交割证书仍由律师控制）' : `未 ready：仍有 ${data.notReadyItems?.length || 0} 项未决`,
        h('span', { style: { marginLeft: 8, color: color.muted } }, data.note || '估算余量非关键路径算法')),
      h('form', { onSubmit: addItem, style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
        h('select', { 'aria-label': '行动类型', value: form.actionType, onChange: (e) => setForm({ ...form, actionType: e.target.value }), style: control },
          ['consent', 'release', 'filing', 'deliverable', 'waiver'].map((v) => h('option', { key: v, value: v }, v))),
        h('select', { 'aria-label': '来源类型', value: form.sourceKind, onChange: (e) => setForm({ ...form, sourceKind: e.target.value }), style: control },
          ['pa', 'dd', 'disclosure', 'summary'].map((v) => h('option', { key: v, value: v }, v))),
        h('input', { 'aria-label': '来源条款', placeholder: '来源条款/ID', value: form.sourceRef, onChange: (e) => setForm({ ...form, sourceRef: e.target.value }), style: control }),
        h('input', { 'aria-label': '标题', placeholder: '交割项标题', value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }), style: control }),
        h('input', { 'aria-label': '截止日期', placeholder: 'YYYY-MM-DD', value: form.dueOn, onChange: (e) => setForm({ ...form, dueOn: e.target.value }), style: { ...control, width: 115 } }),
        h('input', { 'aria-label': '估时天数', placeholder: '估时天', value: form.estimateDays, onChange: (e) => setForm({ ...form, estimateDays: e.target.value }), style: { ...control, width: 70 } }),
        h('label', null, h('input', { type: 'checkbox', checked: form.blocking, onChange: (e) => setForm({ ...form, blocking: e.target.checked }) }), ' 阻塞'),
        h('button', { type: 'submit', disabled: busy || !form.sourceRef.trim(), style: control }, '新增项')),
      h('div', { style: { marginBottom: 6 } },
        h('input', { 'aria-label': '完成或豁免凭据', placeholder: '凭据（satisfied/waived/replaced 必填）', value: evidenceNote, onChange: (e) => setEvidenceNote(e.target.value), style: { ...control, width: 320 } })),
      data && h('table', { 'aria-label': '交割清单', style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['标题', '分类', '阻塞', '状态', '截止', '阻塞关系/余量', '操作'].map((t) => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, (data.items || []).map((item) => h('tr', { key: item.id },
          h('td', { style: leadCell }, item.title),
          h('td', { style: leadCell }, item.category),
          h('td', { style: leadCell }, item.blocking ? '是' : '否'),
          h('td', { style: leadCell }, item.status),
          h('td', { style: leadCell }, item.dueOn || '—'),
          h('td', { style: leadCell }, `blockedBy:${(item.blockedBy || []).length} · slack:${item.slackDays ?? '—'} · ${item.atRisk ? 'at-risk' : 'ok'}`),
          h('td', { style: leadCell },
            ['open', 'satisfied', 'waived', 'replaced', 'pending_countersignature'].map((st) =>
              button(st, () => setStatus(item, st), busy || item.status === st, { key: st, style: { ...control, marginRight: 3, fontSize: 12 } }))))))),
      h('p', { style: { color: color.muted, fontSize: 12 } }, '注：余量提示仅做确定性到期日减估时，估算余量非关键路径算法。'))
  }
  // ── P14-W58（A0095/A0270）：审查详情升级路由与双路径签核面板 ──
  function ReviewSignoffPanel({ review, escalations = [], signoffs = [], signoffSummary = {}, onRefresh, disabled = false }) {
    const [evidenceById, setEvidenceById] = useState({})
    const [decidedBy, setDecidedBy] = useState('')
    const [decision, setDecision] = useState('approved')
    const [reason, setReason] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (onRefresh) await onRefresh() } catch (e) { setError(e.message || '操作失败') } finally { setBusy(false) }
    }
    const markSent = (esc) => run(async () => {
      const sentEvidence = (evidenceById[esc.id] || '').trim()
      const res = await api('/nonlit/reviews/escalations', { id: review.id, escalationId: esc.id, status: 'sent', sentEvidence })
      if (!res.ok) throw new Error(res.message || '未记录为 sent')
      setNotice('已登记人工发送凭据')
    })
    const addSignoff = () => run(async () => {
      await api('/nonlit/reviews/signoffs', { id: review.id, decided_by: decidedBy, decision, reason, basis_revision: review.revision })
      setDecidedBy(''); setReason(''); setNotice('已记录内档自述签核（attested_unverified）')
    })
    const verify = (s) => run(async () => {
      await api('/nonlit/reviews/signoffs/verify', { id: review.id, signoffId: s.id })
      setNotice('已完成真实权限校验（authority_verified）')
    })
    return h('section', { 'data-review-signoff-panel': review?.id || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '升级路由与双路径签核'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      signoffSummary.clearToSend
        ? h('p', { 'data-clear-to-send': 'true' }, 'Clear to send（已配置角色制度且 authority_verified；不是法律承诺）')
        : h('p', { 'data-clear-to-send': 'false', style: { color: color.muted } }, '未达到 Clear to send（不是法律承诺；不阻断本地编辑与导出）'),
      h('div', { 'data-escalations': true },
        escalations.map((esc) => h('div', { key: esc.id, style: { borderTop: `1px solid ${color.border}`, padding: '6px 0' } },
          h('strong', null, `${esc.approver} · ${esc.status}`),
          esc.draft_ask && h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12, margin: '4px 0' } }, esc.draft_ask),
          esc.status === 'drafted' && h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            h('input', { 'aria-label': '发送凭据', placeholder: '实际发送凭据（未发送勿填）', value: evidenceById[esc.id] || '', onChange: (e) => setEvidenceById({ ...evidenceById, [esc.id]: e.target.value }), style: control }),
            button('登记已发送', () => markSent(esc), disabled || busy))))),
      h('div', { 'data-signoffs': true, style: { marginTop: 8 } },
        signoffs.map((s) => h('div', { key: s.id, style: { borderTop: `1px solid ${color.border}`, padding: '6px 0' } },
          h('span', { 'data-authority-status': s.authority_status },
            s.authority_status === 'authority_verified' ? 'authority_verified' : 'attested_unverified（未验证身份）'),
          s.stale && h('span', { 'data-signoff-stale': 'true', style: { color: color.danger, marginLeft: 6 } }, '旧版本'),
          ` · ${s.decided_by} · ${s.decision} · rev ${s.basis_revision}`,
          s.authority_status !== 'authority_verified' && button('权限校验', () => verify(s), disabled || busy, { style: { ...control, marginLeft: 8 } })))),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 } },
        h('input', { 'aria-label': '签核人（自述）', placeholder: '签核人姓名', value: decidedBy, onChange: (e) => setDecidedBy(e.target.value), style: control }),
        h('select', { 'aria-label': '签核决定', value: decision, onChange: (e) => setDecision(e.target.value), style: control },
          h('option', { value: 'approved' }, 'approved'),
          h('option', { value: 'rejected' }, 'rejected'),
          h('option', { value: 'conditional' }, 'conditional'),
          h('option', { value: 'pending' }, 'pending')),
        h('input', { 'aria-label': '签核理由', placeholder: '理由', value: reason, onChange: (e) => setReason(e.target.value), style: control }),
        button('记录自述签核', addSignoff, disabled || busy || !decidedBy.trim())))
  }

  // ── P14-W58（A0703）：非诉事项和解要约/接受闸与 30 天陈旧旗面板 ──
  function MatterGatePanel({ matter, settlement = { offers: [], acceptances: [] }, stale = {}, onRefresh, disabled = false }) {
    const [terms, setTerms] = useState('')
    const [authorizedBy, setAuthorizedBy] = useState('')
    const [authorityBasis, setAuthorityBasis] = useState('')
    const [clearReason, setClearReason] = useState('')
    const [gatePrompt, setGatePrompt] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (onRefresh) await onRefresh() } catch (e) { setError(e.message || '操作失败') } finally { setBusy(false) }
    }
    const logOffer = () => run(async () => {
      await api('/nonlit/matters/offer', { id: matter.id, terms })
      setTerms(''); setNotice('已登记要约（不会自动结案）')
    })
    const logAcceptance = (confirmed = true) => run(async () => {
      const res = await api('/nonlit/matters/acceptance', { id: matter.id, terms, authorized_by: authorizedBy, authority_basis: authorityBasis, confirmed })
      if (res.gated) { setGatePrompt(res); return }
      setGatePrompt(null); setTerms(''); setAuthorizedBy(''); setAuthorityBasis(''); setNotice('已登记和解接受授权痕迹')
    })
    const clearStale = () => run(async () => {
      await api('/nonlit/matters/stale', { id: matter.id, action: 'clear', reason: clearReason })
      setClearReason(''); setNotice('已清除陈旧旗并保留历史')
    })
    return h('section', { 'data-matter-gate-panel': matter?.id || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '和解要约 / 接受闸 / 陈旧异常'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      stale.flag && h('div', { 'data-matter-stale': 'true', role: 'alert', style: { color: color.danger, marginBottom: 6 } },
        `该未结案事项已超过 30 天未更新（stale_since: ${stale.since || '未知'}）`,
        h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
          h('input', { 'aria-label': '更新理由', placeholder: '填写更新理由以清除陈旧旗', value: clearReason, onChange: (e) => setClearReason(e.target.value), style: control }),
          button('清除陈旧旗', clearStale, disabled || busy || !clearReason.trim()))),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { 'aria-label': '和解条款', placeholder: '要约/接受条款摘要', value: terms, onChange: (e) => setTerms(e.target.value), style: control }),
        h('input', { 'aria-label': '授权人', placeholder: 'authorized_by', value: authorizedBy, onChange: (e) => setAuthorizedBy(e.target.value), style: control }),
        h('input', { 'aria-label': '授权依据', placeholder: 'authority_basis', value: authorityBasis, onChange: (e) => setAuthorityBasis(e.target.value), style: control }),
        button('登记要约（不结案）', logOffer, disabled || busy || !terms.trim()),
        button('确认接受和解', () => logAcceptance(true), disabled || busy || !terms.trim())),
      gatePrompt && h('div', { 'data-acceptance-gate': 'true', style: { border: `1px solid ${color.danger}`, padding: 8, margin: '6px 0' } },
        h('p', null, gatePrompt.message),
        h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, JSON.stringify(gatePrompt.onePageSummary, null, 2))),
      h('p', { style: { color: color.muted, fontSize: 12 } },
        `要约记录：${(settlement.offers || []).length} 条 · 实际接受：${(settlement.acceptances || []).length} 条`))
  }
  function TeamPanel({ caseId, api: requestApi }) {
    const call = requestApi || api
    const [status, setStatus] = useState(null)
    const [teamName, setTeamName] = useState(''), [myName, setMyName] = useState('')
    const [joinTeamId, setJoinTeamId] = useState(''), [joinCode, setJoinCode] = useState(''), [peerUrl, setPeerUrl] = useState('')
    const [targetMemberId, setTargetMemberId] = useState(''), [noteText, setNoteText] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      try {
        const s = await call('/team/status')
        setStatus(s)
        if (!targetMemberId && s?.memberId) setTargetMemberId(s.memberId)
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId])
    const run = async (fn, okMsg) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (okMsg) setNotice(okMsg); await load() }
      catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const members = status?.roster?.members || []
    const edits = (status?.edits || []).filter((e) => !caseId || e.caseId === caseId)
    const selectedFields = new Set(status?.selectedFields || [])
    const availableFields = status?.availableFields || []
    const toggleField = (field) => {
      const next = new Set(selectedFields)
      if (next.has(field)) next.delete(field); else next.add(field)
      run(() => call('/team/join', { action: 'fields', fields: [...next] }), '可公开字段已更新')
    }
    return h('section', { 'data-team-panel': caseId || 'global', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginTop: 12 } },
      h('h3', { style: { margin: '0 0 8px' } }, '团队 LAN 接力与备注'),
      h('p', { style: { color: color.muted, fontSize: 12, margin: '0 0 8px' } },
        status?.trustModel || '全包接力（共享密钥仅挡队外请求，非逐人保密隔离，非端到端加密，非独立作者认证）'),
      status && h('p', { 'data-team-transport': status.transport, style: { fontSize: 12, margin: '0 0 8px' } },
        `状态：${status.joined ? `已加入 ${status.teamName}（${status.role}）` : '未加入'} · 监听：${status.listening ? `开启（${status.port}）` : '已停'} · mDNS：${status.mdnsAvailable ? '可用' : '不可用（本地回环中继）'}`),
      status?.kickedNotice && h('p', { role: 'alert', style: { color: color.danger } }, `已被移出团队：${status.kickedNotice}`),
      status?.duplicateNotice && h('p', { role: 'alert', style: { color: color.danger } }, status.duplicateNotice),
      (status?.conflicts || []).length > 0 && h('div', { 'data-team-conflicts': true, role: 'alert', style: { color: color.danger, marginBottom: 8 } },
        `检测到 ${status.conflicts.length} 条同 seq 异内容冲突，已保留本地记录待人工核对。`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      !status?.joined ? h('div', { style: { display: 'grid', gap: 8 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h('input', { 'aria-label': '团队名称', placeholder: '新团队名称', value: teamName, onChange: (e) => setTeamName(e.target.value), style: control }),
          h('input', { 'aria-label': '本人名称', placeholder: '本人显示名', value: myName, onChange: (e) => setMyName(e.target.value), style: control }),
          button('创建团队', () => run(() => call('/team/join', { action: 'create', teamName, myName }), '团队已创建'), busy || !teamName.trim() || !myName.trim())),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h('input', { 'aria-label': '团队 ID', placeholder: '团队 ID', value: joinTeamId, onChange: (e) => setJoinTeamId(e.target.value), style: control }),
          h('input', { 'aria-label': '配对码', placeholder: '6 位一次配对码', value: joinCode, onChange: (e) => setJoinCode(e.target.value), style: control }),
          h('input', { 'aria-label': '团队长地址', placeholder: 'http://127.0.0.1:PORT', value: peerUrl, onChange: (e) => setPeerUrl(e.target.value), style: control }),
          h('input', { 'aria-label': '加入显示名', placeholder: '本人显示名', value: myName, onChange: (e) => setMyName(e.target.value), style: control }),
          button('加入团队', () => run(() => call('/team/join', { teamId: joinTeamId, code: joinCode, peerUrl, myName }), '已加入团队'), busy || !joinTeamId.trim() || !joinCode.trim() || !peerUrl.trim() || !myName.trim())))
        : h('div', { style: { display: 'grid', gap: 10 } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            status.isLeader && status.pairingCode && h('span', { 'data-team-pairing': true }, `一次配对码：${status.pairingCode}`),
            button(status.lanEnabled ? '停用局域网监听' : '启用局域网监听', () => run(() => call('/team/join', { action: 'enable', enabled: !status.lanEnabled }), '监听状态已切换'), busy),
            button('立即接力同步', () => run(() => call('/team/join', { action: 'sync' }), '同步完成'), busy),
            button('清空团队缓存', () => run(() => call('/team/clear', { clearSecret: false }), '团队缓存已清空（本地案件保留）'), busy),
            button('退出团队', () => run(() => call('/team/leave', { action: 'leave' }), '已退出团队（本地案件保留）'), busy)),
          h('div', null,
            h('strong', null, '可公开登记字段（不含正文/报告/路径/密钥）：'),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 } },
              availableFields.map((f) => h('label', { key: f, style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
                h('input', { type: 'checkbox', checked: selectedFields.has(f), disabled: busy || f === 'id' || f === 'name', onChange: () => toggleField(f) }), f)))),
          h('div', null,
            h('strong', null, `团队成员（${members.length}）：`),
            h('span', null, members.map((m) => `${m.name}(${m.role})`).join('、') || '无')),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('select', { 'aria-label': '目标成员', value: targetMemberId, onChange: (e) => setTargetMemberId(e.target.value), style: control },
              members.map((m) => h('option', { key: m.memberId, value: m.memberId }, m.name))),
            h('input', { 'aria-label': '团队备注内容', placeholder: '输入团队备注（仅备注，不改本地案件状态）', value: noteText, onChange: (e) => setNoteText(e.target.value), style: { ...control, flex: '1 1 240px' } }),
            button('提交备注', () => run(() => call('/team/edits', { targetMemberId, caseId, field: 'note', value: noteText }).then(() => setNoteText('')), '备注已排队'), busy || !noteText.trim() || !targetMemberId),
            button('应用待处理备注', () => run(() => call('/team/edits/apply', { action: 'apply' }), '已应用本人案件待处理备注'), busy)),
          h('div', { 'data-team-edits': true },
            h('strong', null, `本案团队备注接力（${edits.length} 条${status.editsHasMore ? ' · 有更多分页' : ''}）：`),
            edits.length === 0 ? h('p', { style: { color: color.muted } }, '暂无备注。') :
              h('ul', null, edits.map((e) => h('li', { key: e.id, 'data-team-edit-state': e.state, style: { marginBottom: 4 } },
                `[${e.state}] ${e.editorName}：${e.value} `,
                e.targetMemberId === status.memberId && (e.state === 'pending' || e.state === 'applied') &&
                  button('撤销', () => run(() => call('/team/edits/apply', { action: 'revert', editId: e.id }), '备注已撤销'), busy),
                e.targetMemberId === status.memberId && e.state === 'applied' &&
                  button('转为本案笔记', () => run(() => call('/team/edits/apply', { action: 'convert_to_note', editId: e.id }), '已显式转为本案工作笔记（保作者来源）'), busy)))))))
  }
  /* P14-W03 (A0563): 案件访问权限两列面板与批量授权结果。 */
  function CaseAccessPanel({ caseId, api: requestApi }) {
    const [perm, setPerm] = useState(null)
    const [principalId, setPrincipalId] = useState('')
    const [role, setRole] = useState('viewer')
    const [batchIds, setBatchIds] = useState(caseId || '')
    const [batchResults, setBatchResults] = useState([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const load = async () => {
      setBusy(true); setError('')
      try {
        const res = await requestApi('/permissions/list?caseId=' + encodeURIComponent(caseId))
        setPerm(res)
      } catch (e) { setError(e.message || '加载权限失败') } finally { setBusy(false) }
    }
    useEffect(() => { if (caseId) load() }, [caseId])
    const submitBatch = async (remove) => {
      const ids = batchIds.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
      if (!ids.length || !principalId.trim()) { setError('请输入主体 ID 与目标案件 ID'); return }
      setBusy(true); setError(''); setNotice('')
      try {
        const items = ids.map((id) => ({ caseId: id, principalId: principalId.trim(), ...(remove ? { remove: true } : { role }) }))
        const res = await requestApi('/permissions/batch', { items })
        setBatchResults(res.results || [])
        setNotice(`批量完成：成功 ${res.succeeded ?? 0}，失败 ${res.failed ?? 0}`)
        await load()
      } catch (e) { setError(e.message || '批量授权失败') } finally { setBusy(false) }
    }
    return h('section', { 'data-case-access-panel': true, 'aria-label': '访问权限', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '12px 0' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 } },
        h('h3', { style: { margin: 0, fontSize: 14 } }, '访问权限（所有者 / 授权人 / 批量逐案）'),
        button('刷新', load, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status', style: { color: color.muted } }, notice),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 14 } },
        h('div', { 'data-access-col-subjects': true },
          h('strong', null, '成员 / 组授权输入'),
          h('div', { style: { display: 'grid', gap: 8, marginTop: 8 } },
            h('input', { 'aria-label': '授权主体 ID', placeholder: 'principalId 或 groupId', value: principalId, onChange: (e) => setPrincipalId(e.target.value), style: control }),
            h('select', { 'aria-label': '案件权限角色', value: role, onChange: (e) => setRole(e.target.value), style: control },
              [['viewer', 'viewer（只读）'], ['assistant', 'assistant（协办）'], ['reviewer', 'reviewer（审校）'], ['owner', 'owner（所有者）']].map(([k, l]) => h('option', { key: k, value: k }, l))),
            h('textarea', { 'aria-label': '批量案件 ID', placeholder: '多个 caseId 用逗号或换行分隔', value: batchIds, onChange: (e) => setBatchIds(e.target.value), style: { ...control, minHeight: 54 } }),
            h('div', { style: { display: 'flex', gap: 8 } },
              button('授权/更新', () => submitBatch(false), busy),
              button('撤销', () => submitBatch(true), busy)))),
        h('div', { 'data-access-col-grants': true },
          h('strong', null, `当前授权（所有者：${perm?.owner?.principal ?? '未登记'}）`),
          perm?.grants?.length ? h('ul', { style: { paddingLeft: 18, margin: '8px 0' } },
            perm.grants.map((g) => h('li', { key: g.principal, 'data-grant-role': g.role }, `${g.principal} · ${g.role}${g.inherited ? '（继承只读）' : ''}`)))
            : h('p', { style: { color: color.muted } }, '暂无登记授权（单机模式或未配置团队）。'),
          batchResults.length > 0 && h('div', { 'data-batch-results': true, style: { marginTop: 8, borderTop: '1px dashed var(--ds-border)', paddingTop: 8 } },
            h('strong', { style: { fontSize: 12 } }, '逐案批量结果'),
            h('ul', { style: { paddingLeft: 18, margin: '4px 0' } },
              batchResults.map((r, i) => h('li', { key: `${r.caseId}-${i}`, 'data-batch-ok': r.ok ? 'true' : 'false' },
                `${r.caseId} · ${r.ok ? '成功 (' + r.action + ')' : '失败：' + (r.code || '') + ' ' + (r.error || '')}`)))))))
  }
  function MaterialsTab({ caseId, api: requestApi } = {}) {
    const call = requestApi || api
    const [items, setItems] = useState([])
    const [editing, setEditing] = useState(null)
    const [draft, setDraft] = useState({ summary: '', purposeNote: '', dateFrom: '', dateTo: '' })
    const [filter, setFilter] = useState({ partyId: '', type: '', dateFrom: '', pendingOnly: false })
    const [dragId, setDragId] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      const qs = new URLSearchParams({ caseId })
      if (filter.partyId) qs.set('partyId', filter.partyId)
      if (filter.type) qs.set('type', filter.type)
      if (filter.dateFrom) qs.set('dateFrom', filter.dateFrom)
      if (filter.pendingOnly) qs.set('pendingOnly', '1')
      try {
        const res = await call(`/materials?${qs.toString()}`)
        setItems(res.materials || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId, filter.partyId, filter.type, filter.dateFrom, filter.pendingOnly])
    const saveMeta = async () => {
      if (!editing) return
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await call('/materials/metadata', {
          id: editing.id,
          expectedMetadataRevision: editing.metadataRevision,
          patch: {
            summary: draft.summary === '' ? null : draft.summary,
            purposeNote: draft.purposeNote === '' ? null : draft.purposeNote,
            dateFrom: draft.dateFrom === '' ? null : draft.dateFrom,
            dateTo: draft.dateTo === '' ? null : draft.dateTo,
          },
        })
        setNotice(res.changed ? `已更新（v${res.material.metadataRevision}）` : '零差异未升版')
        setEditing(null)
        await load()
      } catch (e) {
        setError(e.message)
        if (String(e.message).includes('409') || String(e.code || '').includes('conflict')) await load()
      } finally { setBusy(false) }
    }
    const onDropRow = async (targetId) => {
      if (!dragId || dragId === targetId) return
      const list = [...items]
      const from = list.findIndex((x) => x.id === dragId)
      const to = list.findIndex((x) => x.id === targetId)
      if (from < 0 || to < 0) return
      const [moved] = list.splice(from, 1)
      list.splice(to, 0, moved)
      setItems(list); setDragId(null)
      try {
        await call('/materials/reorder', { caseId, orderedIds: list.map((x) => x.id) })
        setNotice('分组顺序已保存')
        await load()
      } catch (e) { setError(e.message); await load() }
    }
    return h('section', { 'data-materials-tab': caseId || '' },
      h('h3', null, '案件材料体系'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { 'aria-label': '按当事人过滤', placeholder: 'partyId', value: filter.partyId, onChange: (e) => setFilter((f) => ({ ...f, partyId: e.target.value })), style: control }),
        h('input', { 'aria-label': '按类型过滤', placeholder: '类型', value: filter.type, onChange: (e) => setFilter((f) => ({ ...f, type: e.target.value })), style: control }),
        h('input', { 'aria-label': '起始日期', placeholder: 'YYYY-MM-DD', value: filter.dateFrom, onChange: (e) => setFilter((f) => ({ ...f, dateFrom: e.target.value })), style: control }),
        h('label', null, h('input', { type: 'checkbox', checked: filter.pendingOnly, onChange: (e) => setFilter((f) => ({ ...f, pendingOnly: e.target.checked })) }), '仅待核')),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['序', '大类', '立场', '类型', '当事人', '证明目的', '版本', '操作'].map((t) => h('th', { key: t }, t)))),
        h('tbody', null, items.map((m) => h('tr', {
          key: m.id, draggable: true,
          onDragStart: () => setDragId(m.id),
          onDragOver: (e) => e.preventDefault(),
          onDrop: () => onDropRow(m.id),
        },
          h('td', null, m.groupOrder),
          h('td', null, m.category),
          h('td', null, m.side),
          h('td', null, m.type),
          h('td', null, (m.partyIds || []).join('、')),
          h('td', null, m.purposeNote),
          h('td', null, `v${m.metadataRevision}`),
          h('td', null, button('编辑', () => {
            setEditing(m)
            setDraft({ summary: m.summary || '', purposeNote: m.purposeNote || '', dateFrom: m.dateFrom || '', dateTo: m.dateTo || '' })
          }, busy)))))),
      editing && h('div', { 'data-material-editor': editing.id, style: { border: `1px solid ${color.border}`, padding: 8, marginTop: 8 } },
        h('div', null, `编辑 ${editing.evidenceName || editing.id}（v${editing.metadataRevision}）`),
        h('input', { placeholder: '摘要（留空清空）', value: draft.summary, onChange: (e) => setDraft((d) => ({ ...d, summary: e.target.value })), style: control }),
        h('input', { placeholder: '证明目的', value: draft.purposeNote, onChange: (e) => setDraft((d) => ({ ...d, purposeNote: e.target.value })), style: control }),
        h('input', { placeholder: '起始日期', value: draft.dateFrom, onChange: (e) => setDraft((d) => ({ ...d, dateFrom: e.target.value })), style: control }),
        h('input', { placeholder: '结束日期', value: draft.dateTo, onChange: (e) => setDraft((d) => ({ ...d, dateTo: e.target.value })), style: control }),
        button('保存', saveMeta, busy),
        button('取消', () => setEditing(null), busy)))
  }

  function VolumePanel({ caseId, api: requestApi } = {}) {
    const call = requestApi || api
    const [volumes, setVolumes] = useState([])
    const [volumeNo, setVolumeNo] = useState(''), [name, setName] = useState('')
    const [localPath, setLocalPath] = useState(''), [password, setPassword] = useState('')
    const [workspaceEvId, setWorkspaceEvId] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      try {
        const res = await call(`/materials/volumes?caseId=${encodeURIComponent(caseId)}`)
        setVolumes(res.volumes || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId])
    const submit = async (payload, okMsg) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await call('/materials/volume/create', payload)
        setPassword('')
        setNotice(res.locked ? '已登记为 locked（加密 PDF 未提供密码）' : okMsg)
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-volume-panel': caseId || '' },
      h('h3', null, '卷宗登记'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '卷号', value: volumeNo, onChange: (e) => setVolumeNo(e.target.value), style: control }),
        h('input', { placeholder: '卷名', value: name, onChange: (e) => setName(e.target.value), style: control }),
        h('input', { placeholder: '本地 PDF 路径', value: localPath, onChange: (e) => setLocalPath(e.target.value), style: control }),
        h('input', { type: 'password', placeholder: 'PDF 密码（仅提交不回显）', value: password, onChange: (e) => setPassword(e.target.value), style: control }),
        button('登记本地 PDF', () => submit({ caseId, volumeNo, name, path: localPath, ...(password ? { password } : {}) }, '本地 PDF 卷宗已登记'), busy || !volumeNo || !name || !localPath),
        h('input', { placeholder: '已有材料 evidenceId', value: workspaceEvId, onChange: (e) => setWorkspaceEvId(e.target.value), style: control }),
        button('引用已有材料', () => submit({ caseId, volumeNo, name, evidenceId: workspaceEvId }, '工作区材料已归卷'), busy || !volumeNo || !name || !workspaceEvId)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      volumes.map((v) => h('div', { key: v.id, style: { border: `1px solid ${color.border}`, padding: 8, marginBottom: 6 } },
        h('strong', null, `${v.volumeNo} · ${v.name}`),
        h('ul', null, (v.items || []).map((it) => h('li', { key: it.evidenceId },
          `${it.name}（物理页:${it.physicalPages || '-'} / 卷页:${it.volumePage || 0}）`,
          it.locked && h('span', { 'data-locked-badge': true }, ' [locked]'),
          it.missingFile && h('span', { 'data-missing-badge': true, style: { color: color.danger } }, ' [缺文件]')))))))
  }

  function TagFilterBar({ domain = 'case', api: requestApi, onQuery } = {}) {
    const call = requestApi || api
    const [defs, setDefs] = useState([])
    const [newName, setNewName] = useState(''), [newKind, setNewKind] = useState('enum'), [newValuesText, setNewValuesText] = useState('')
    const [selected, setSelected] = useState({})
    const [mode, setMode] = useState('OR')
    const [impact, setImpact] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState('')
    const load = async () => {
      try {
        const res = await call(`/tags/defs?domain=${encodeURIComponent(domain)}`)
        setDefs(res.defs || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [domain])
    const createDef = async () => {
      setError(''); setNotice('')
      try {
        const values = newKind === 'enum' ? newValuesText.split('\n').filter((x) => x !== '') : []
        await call('/tags/defs/create', { domain, name: newName, kind: newKind, values })
        setNewName(''); setNewValuesText(''); setNotice('标签已创建')
        await load()
      } catch (e) { setError(e.message) }
    }
    const runQuery = async () => {
      const conds = Object.entries(selected)
        .filter(([, vals]) => vals && vals.length > 0)
        .map(([tagId, values]) => ({ tagId, values, op: 'OR' }))
      try {
        const res = await call('/tags/query', { domain, conds, mode })
        if (onQuery) onQuery(res)
        setNotice(`命中 ${res.count} 条`)
      } catch (e) { setError(e.message) }
    }
    const toggleValue = (tagId, value) => {
      setSelected((prev) => {
        const cur = new Set(prev[tagId] || [])
        if (cur.has(value)) cur.delete(value); else cur.add(value)
        return { ...prev, [tagId]: [...cur] }
      })
    }
    return h('section', { 'data-tag-filter-bar': domain },
      h('h3', null, `统一标签（${domain}）`),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '标签名', value: newName, onChange: (e) => setNewName(e.target.value), style: control }),
        h('select', { value: newKind, onChange: (e) => setNewKind(e.target.value), style: control },
          h('option', { value: 'boolean' }, '布尔'),
          h('option', { value: 'enum' }, '多值枚举')),
        newKind === 'enum' && h('textarea', { placeholder: '每行一个选项值（不按逗号拆分）', value: newValuesText, onChange: (e) => setNewValuesText(e.target.value), style: control }),
        button('新建标签', createDef, !newName.trim())),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        defs.map((d) => h('div', { key: d.id, style: { border: `1px solid ${color.border}`, padding: 6 } },
          h('strong', null, `${d.name} (${d.kind})`),
          d.kind === 'boolean'
            ? h('label', null, h('input', { type: 'checkbox', checked: (selected[d.id] || []).includes('__bool__'), onChange: () => toggleValue(d.id, '__bool__') }), '已标记')
            : (d.values || []).map((v) => h('label', { key: v, style: { marginLeft: 6 } },
              h('input', { type: 'checkbox', checked: (selected[d.id] || []).includes(v), onChange: () => toggleValue(d.id, v) }), v)),
          button('预览改名影响', async () => {
            const next = `${d.name}_renamed`
            setImpact(await call('/tags/defs/rename', { domain, tagId: d.id, newName: next }))
          }))),
        h('select', { value: mode, onChange: (e) => setMode(e.target.value), style: control },
          h('option', { value: 'OR' }, '标签间 OR'),
          h('option', { value: 'AND' }, '标签间 AND')),
        button('筛选', runQuery)),
      impact && h('p', { 'data-tag-impact': true }, `影响 ${impact.affectedCount} 条赋值（${impact.oldName} → ${impact.newName}）`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice))
  }

  function BundleMergeDialog({ api: requestApi, onMerged } = {}) {
    const call = requestApi || api
    const [zipPath, setZipPath] = useState('')
    const [preview, setPreview] = useState(null)
    const [targetCaseId, setTargetCaseId] = useState('')
    const [report, setReport] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const doPreview = async () => {
      setBusy(true); setError(''); setReport(null)
      try {
        const res = await call('/bundle/preview', { zipPath })
        setPreview(res)
        if (!targetCaseId && res.candidates?.[0]) setTargetCaseId(res.candidates[0].caseId)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const doMerge = async (createNew = false) => {
      setBusy(true); setError('')
      try {
        const res = await call('/bundle/merge', { zipPath, targetCaseId: createNew ? undefined : targetCaseId, createNew, confirm: true })
        setReport(res)
        if (onMerged) onMerged(res)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-bundle-merge-dialog': true },
      h('h3', null, '案件资料包合并'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '资料包 ZIP 路径', value: zipPath, onChange: (e) => setZipPath(e.target.value), style: { ...control, flex: '1 1 260px' } }),
        button('预览资料包', doPreview, busy || !zipPath.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      preview && h('div', { 'data-bundle-preview': true },
        h('div', null, `候选匹配案件（${(preview.candidates || []).length}）：`),
        h('select', { value: targetCaseId, onChange: (e) => setTargetCaseId(e.target.value), style: control },
          (preview.candidates || []).map((c) => h('option', { key: c.caseId, value: c.caseId }, `${c.name} (${c.caseNo || c.caseId})`))),
        h('ul', null, (preview.files || []).map((f) => h('li', { key: f.rel }, `${f.name} · hashMatch=${String(f.hashMatch)} · ${f.status}`))),
        (preview.violations || []).length > 0 && h('p', { style: { color: color.danger } }, `校验拒绝：${JSON.stringify(preview.violations)}`),
        button('合并到选定案件', () => doMerge(false), busy || !targetCaseId),
        button('新建草稿案并合并', () => doMerge(true), busy)),
      report && h('div', { 'data-bundle-report': true },
        h('p', null, `新增 ${report.added} · 跳过 ${report.skipped} · 失败 ${(report.failed || []).length} · 保留冲突字段 ${(report.fieldConflicts || []).length}`),
        (report.failed || []).length > 0 && button('重试合并', () => doMerge(false), busy)))
  }

  import { createContactImportWizard } from './contact-import.js'
const ContactImportWizard = createContactImportWizard(React)
/* ── P12-W11：全所主数据与利冲五面板（CourtsAdminPanel / ConflictScanPanel / ClientProfileExtraFields / CrossCaseContactSearch / VendorsPanel） ── */

  function CourtsAdminPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [courts, setCourts] = useState([])
    const [form, setForm] = useState({ name: '', level: '', courtKind: '', address: '', contact: '', externalCode: '', externalProvider: '', fnScope: '', territoryScope: '', sourceNote: '', validFrom: '', sourceUpdatedAt: '' })
    const [csvText, setCsvText] = useState('')
    const [csvResult, setCsvResult] = useState(null)
    const [includeDeactivated, setIncludeDeactivated] = useState(false)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = async (inc = includeDeactivated) => {
      try {
        const res = await call('/courts?includeDeactivated=' + (inc ? '1' : '0'))
        setCourts(res.courts || [])
      } catch (e) { setError(e.message) }
    }
    const create = async () => {
      setBusy(true); setError('')
      try {
        const scopes = []
        if (form.fnScope.trim()) scopes.push({ kind: 'function', value: form.fnScope.trim(), sourceNote: form.sourceNote.trim() })
        if (form.territoryScope.trim()) scopes.push({ kind: 'territory', value: form.territoryScope.trim(), sourceNote: form.sourceNote.trim() })
        await call('/courts', { ...form, scopes })
        setForm({ name: '', level: '', courtKind: '', address: '', contact: '', externalCode: '', externalProvider: '', fnScope: '', territoryScope: '', sourceNote: '', validFrom: '', sourceUpdatedAt: '' })
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const deactivate = async (id) => {
      setBusy(true); setError('')
      try { await call('/courts/deactivate', { id }); await load() }
      catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const importCsv = async () => {
      setBusy(true); setError(''); setCsvResult(null)
      try {
        const rows = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
          const [name = '', level = '', externalCode = '', externalProvider = ''] = line.split(',').map((s) => s.trim())
          return { name, level, externalCode, externalProvider }
        })
        setCsvResult(await call('/courts/import-csv', { rows }))
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-courts-admin-panel': true },
      h('h3', null, '全所法院名录'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        button('刷新名录', () => load(), busy),
        h('label', null, h('input', { type: 'checkbox', checked: includeDeactivated, onChange: (e) => { setIncludeDeactivated(e.target.checked); load(e.target.checked) } }), ' 含已停用')),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 6, marginBottom: 8 } },
        h('input', { placeholder: '法院名称 *', value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }), style: control }),
        h('input', { placeholder: '层级（人工配置）', value: form.level, onChange: (e) => setForm({ ...form, level: e.target.value }), style: control }),
        h('input', { placeholder: '职能域（如 执行）', value: form.fnScope, onChange: (e) => setForm({ ...form, fnScope: e.target.value }), style: control }),
        h('input', { placeholder: '地域域（如 甲市）', value: form.territoryScope, onChange: (e) => setForm({ ...form, territoryScope: e.target.value }), style: control }),
        h('input', { placeholder: '管辖来源（空=UNKNOWN）', value: form.sourceNote, onChange: (e) => setForm({ ...form, sourceNote: e.target.value }), style: control }),
        h('input', { placeholder: '外部编码', value: form.externalCode, onChange: (e) => setForm({ ...form, externalCode: e.target.value }), style: control }),
        button('新建法院', create, busy || !form.name.trim())),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('textarea', { placeholder: '导入 CSV：名称,层级,外部编码,来源', value: csvText, onChange: (e) => setCsvText(e.target.value), style: { ...control, flex: 1, minHeight: 56 } }),
        button('导入 CSV', importCsv, busy || !csvText.trim())),
      csvResult && h('div', { 'data-courts-csv-result': true },
        h('p', null, `已导入 ${csvResult.importedCount} · 失败 ${csvResult.failedCount}`),
        (csvResult.failed || []).map((f) => h('div', { key: f.row, style: { color: color.danger } }, `第 ${f.row} 行：${f.error}`))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, courts.map((c) => h('li', { key: c.id },
        `${c.name}${c.deactivated ? '（已停用）' : ''} · 来源 ${c.jurisdictionSource || 'UNKNOWN'} `,
        !c.deactivated && button('停用', () => deactivate(c.id), busy)))))
  }

  function ConflictScanPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [text, setText] = useState('')
    const [role, setRole] = useState('OPPOSING_PARTY')
    const [scope, setScope] = useState('all')
    const [result, setResult] = useState(null)
    const [overrideNote, setOverrideNote] = useState('')
    const [reviewer, setReviewer] = useState('')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const runScan = async () => {
      setBusy(true); setError('')
      try {
        const queries = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((name) => ({ name, role }))
        setResult(await call('/conflicts/scan', { queries, scope }))
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const saveOverride = async (conclusion) => {
      if (!result?.check?.id) return
      setBusy(true); setError('')
      try {
        const rev = result.check.hitDetail?.revision || 1
        const updated = await call('/conflicts/resolve', { id: result.check.id, conclusion, note: overrideNote, reviewer, expectedRevision: rev })
        setResult({ ...result, check: updated })
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-conflict-scan-panel': true },
      h('h3', null, '全所跨案利冲扫描'),
      h('textarea', { placeholder: '每行一个查询主体名称', value: text, onChange: (e) => setText(e.target.value), style: { ...control, width: '100%', minHeight: 60 } }),
      h('div', { style: { display: 'flex', gap: 8, margin: '8px 0' } },
        h('select', { value: role, onChange: (e) => setRole(e.target.value), style: control },
          h('option', { value: 'OPPOSING_PARTY' }, '对方当事人'),
          h('option', { value: 'CLIENT' }, '委托人'),
          h('option', { value: 'THIRD_PARTY' }, '第三人')),
        h('select', { value: scope, onChange: (e) => setScope(e.target.value), style: control },
          h('option', { value: 'all' }, '全部（含归档与隔离）'),
          h('option', { value: 'active' }, '仅在办')),
        button('发起全所扫描', runScan, busy || !text.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      result && h('div', { 'data-conflict-scan-result': true },
        h('p', null, `命中 ${result.hitCount} · 隔离掩码 ${result.maskedHitCount} · authority_status=${result.authority_status || 'UNKNOWN'}`),
        (result.maskedHits || []).map((m, i) => h('div', { key: 'mask-' + i, 'data-conflict-masked': true }, `受限/隔离案件命中（masked）：${m.hitCount} 处`)),
        h('ul', null, (result.hits || []).map((hit, i) => h('li', { key: i }, `${hit.name} · ${hit.hitBasis} · ${hit.conflictKind} · ${hit.identity} · ${hit.severity}`))),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
          h('input', { placeholder: '决定人署名', value: reviewer, onChange: (e) => setReviewer(e.target.value), style: control }),
          h('input', { placeholder: '核对理由', value: overrideNote, onChange: (e) => setOverrideNote(e.target.value), style: { ...control, flex: 1 } }),
          button('记录 override（DIFFERENT）', () => saveOverride('DIFFERENT'), busy || !reviewer.trim() || !overrideNote.trim()),
          button('记录待补充（NEED_INFO）', () => saveOverride('NEED_INFO'), busy || !reviewer.trim() || !overrideNote.trim()))))
  }

  function ClientProfileExtraFields({ profile = {}, onChange } = {}) {
    const keys = [
      ['industry', '行业'], ['products', '服务或产品'], ['scale', '规模'],
      ['regions', '经营地域'], ['regulation', '适用监管'], ['riskPosture', '风险偏好'],
      ['keyIssues', '关键问题'], ['keyContact', '具名联系人'],
    ]
    const meta = profile.meta || {}
    const updateField = (key, val) => onChange?.({ ...profile, [key]: val })
    const updateMeta = (key, mk, val) => onChange?.({ ...profile, meta: { ...meta, [key]: { ...(meta[key] || {}), [mk]: val } } })
    return h('fieldset', { 'data-client-profile-extra-fields': true },
      h('legend', null, '公司维度共享档案（按 clientId/revision 引用）'),
      keys.map(([key, label]) => h('div', { key, style: { display: 'grid', gridTemplateColumns: '120px 1fr 140px 130px', gap: 6, marginBottom: 6 } },
        h('label', null, label),
        h('input', { value: profile[key] || '', onChange: (e) => updateField(key, e.target.value), style: control }),
        h('input', { placeholder: '来源', value: meta[key]?.source || '', onChange: (e) => updateMeta(key, 'source', e.target.value), style: control }),
        h('input', { placeholder: '核验日', type: 'date', value: meta[key]?.verifiedOn || '', onChange: (e) => updateMeta(key, 'verifiedOn', e.target.value), style: control }))),
      h('label', null, '供应商角色 ',
        h('select', { value: profile.supplier || '', onChange: (e) => updateField('supplier', e.target.value), style: control },
          h('option', { value: '' }, '未设置'),
          h('option', { value: '否' }, '否'),
          h('option', { value: 'supplier' }, 'supplier'))))
  }

  function CrossCaseContactSearch({ api: requestApi, onOpenCase } = {}) {
    const call = requestApi || api
    const [q, setQ] = useState('')
    const [res, setRes] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const search = async () => {
      setBusy(true); setError('')
      try { setRes(await call('/clients/cross-case-search?q=' + encodeURIComponent(q.trim()))) }
      catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-cross-case-contact-search': true },
      h('h3', null, '跨案联系人检索'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '按姓名检索法官/书记员/对方律师', value: q, onChange: (e) => setQ(e.target.value), style: { ...control, flex: 1 } }),
        button('检索', search, busy || !q.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      res && h('div', null,
        h('p', null, `共 ${res.total} 组（查询批次 ${res.queryCount}）`),
        h('table', null,
          h('thead', null, h('tr', null, ['机关', '角色', '姓名', '次数', '最新联系方式', '关联案件'].map((t) => h('th', { key: t }, t)))),
          h('tbody', null, (res.groups || []).map((g, i) => h('tr', { key: i },
            h('td', null, g.agency),
            h('td', null, g.role),
            h('td', null, g.name),
            h('td', null, g.count),
            h('td', null, g.latest?.contact || ''),
            h('td', null, (g.caseIds || []).map((cid) => button(cid, () => onOpenCase?.(cid), false, { key: cid })))))))))
  }

  function VendorsPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [vendors, setVendors] = useState([])
    const [stats, setStats] = useState(null)
    const [name, setName] = useState('')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      setBusy(true); setError('')
      try {
        const res = await call('/vendors')
        setVendors(res.vendors || [])
        setStats(await call('/vendors/stats', { amounts: [] }))
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const addVendor = async () => {
      setBusy(true); setError('')
      try {
        await call('/clients', { name: name.trim(), profile: { category: 'supplier', supplier: 'supplier' } })
        setName('')
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-vendors-panel': true },
      h('h3', null, '供应商台账（复用主体档案 supplier 角色）'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '供应商名称', value: name, onChange: (e) => setName(e.target.value), style: control }),
        button('新增供应商', addVendor, busy || !name.trim()),
        button('刷新', load, busy)),
      stats && h('div', { 'data-vendor-stats': true },
        h('p', null, `供应商 ${stats.vendorCount} · 本月新增 ${stats.createdThisMonth} · 文书 ${stats.documentCount} · 待审批 ${stats.pendingReviewCount}`),
        h('p', null, '按币种金额：' + Object.entries(stats.amountsByCurrency || {}).map(([cur, v]) => `${cur} ${v}`).join(' / '))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, vendors.map((v) => h('li', { key: v.id }, `${v.name} · ${v.isRetainedClient ? '兼具委托客户' : '仅供应商（非受委托客户）'}`))))
  }

  /* ── P12-W52：演示案件引导卡 / 案件恢复对话框 / 联系人批量导入入口 / OA 导入面板 ── */

  function DemoSeedCard({ api: requestApi, onCreated } = {}) {
    const call = requestApi || api
    const [status, setStatus] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const createDemo = async (confirmRebuild = false) => {
      setBusy(true); setError('')
      try {
        const res = await call('/demo/create', { confirmRebuild })
        setStatus(res)
        if (res.caseId) onCreated?.(res)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-demo-seed-card': true },
      h('h3', null, '一键体验演示案件（数据为虚构）'),
      h('p', null, '内置民间借贷纠纷 6 份虚构材料；当事人陈述、文书主张与材料摘录分列，删除后不自动补种。'),
      button('一键体验演示案件', () => createDemo(false), busy),
      status?.alreadySeeded && status.state === 'deleted' && button('确认手动重建演示案件', () => createDemo(true), busy),
      status?.caseId && h('p', { 'data-demo-fictional-badge': true }, `演示案 ${status.caseId}（虚构 · 未核实）`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  function CaseRecoveryDialog({ api: requestApi, caseId, expectedRevision, pickState = null, onRecovered } = {}) {
    const call = requestApi || api
    const [dir, setDir] = useState(pickState?.selectedDir || '')
    const [res, setRes] = useState(null)
    const [error, setError] = useState(pickState?.error || '')
    const submit = async (confirm = false) => {
      setError('')
      try {
        const out = await call('/cases/reconnect-dir', { id: caseId, expectedRevision, candidateDir: dir, confirm })
        setRes(out)
        if (out.bound) onRecovered?.(out)
      } catch (e) { setError(e.message) }
    }
    return h('section', { 'data-case-recovery-dialog': true },
      h('h3', null, '案件目录恢复对话框'),
      h('input', { placeholder: '目标目录路径', value: dir, onChange: (e) => setDir(e.target.value), style: control }),
      button('核对并恢复', () => submit(false), !dir.trim() || Boolean(error && !dir)),
      res?.unknownOwnership && h('div', { 'data-recovery-warning': true },
        h('p', null, res.warning),
        button('确认重建目录骨架（不虚构缺失材料）', () => submit(true))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  function ContactImportEntry({ api: requestApi, onDone } = {}) {
    const [open, setOpen] = useState(false)
    return h('div', { 'data-contact-import-entry': true },
      button('批量导入联系人', () => setOpen((v) => !v)),
      open && h(ContactImportWizard, { api: requestApi || api, onDone }))
  }

  function OaImportPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [session, setSession] = useState(null)
    const [error, setError] = useState('')
    const confirm = async () => {
      if (!session?.sessionId) return
      setError('')
      try { setSession(await call('/oa/confirm', { sessionId: session.sessionId, expectedFileSha: session.fileSha256 })) }
      catch (e) { setError(e.message) }
    }
    const retry = async () => {
      if (!session?.sessionId) return
      setError('')
      try { setSession(await call('/oa/retry', { sessionId: session.sessionId })) }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-oa-import-panel': true },
      h('h3', null, '律所 OA 案件/客户批量导入'),
      h('p', null, '无远端凭据时显示 integration_not_configured，本地 Excel 预览与逐案事务不受阻。'),
      session && h('div', null,
        h('p', null, `状态：${session.status} · 成功 ${session.created || 0} / 更新 ${session.updated || 0} / 跳过 ${session.skipped || 0} / 失败 ${session.error || 0} / 取消 ${session.cancelled || 0}`),
        button('确认导入', confirm),
        button('重试失败项', retry)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  /* ── P12-W12 (A0349/A0350/A0428/A0437/A0491/A0565): 六组件 ── */
  function CaseMetaExtraFields({ value = {}, onChange, gate } = {}) {
    const set = (k) => (e) => onChange?.({ ...value, [k]: e.target.value })
    return h('section', { 'data-case-meta-extra-fields': true },
      h('h4', null, '案件著录扩展'),
      gate && gate.ok === false && Array.isArray(gate.missing) && gate.missing.length > 0 && h('p', { role: 'status', style: { color: color.warning || '#b45309' } }, `对手研究/企业消歧待补项（不拦截保存）：${gate.missing.join('、')}`),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 8 } },
        h('label', null, '承办法官/审判庭', h('input', { value: value.judge_name || '', onChange: set('judge_name'), style: control })),
        h('label', null, '对方代理律师姓名', h('input', { value: value.opposing_counsel_name || '', onChange: set('opposing_counsel_name'), style: control })),
        h('label', null, '对方律所全称', h('input', { value: value.opposing_counsel_firm || '', onChange: set('opposing_counsel_firm'), style: control })),
        h('label', null, '对方企业法定全称', h('input', { value: value.opposing_company_name || '', onChange: set('opposing_company_name'), style: control })),
        h('label', null, '对方企业统一社会信用代码（USCC）', h('input', { value: value.opposing_company_uscc || '', onChange: set('opposing_company_uscc'), style: control }))))
  }

  function AssignmentsPanel({ caseId } = {}) {
    const [rows, setRows] = useState([])
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      try { const res = await call(`/assignments?caseId=${encodeURIComponent(caseId)}`); setRows(res.assignments || []) }
      catch (e) { setError(e.message) }
    }
    const addMember = async (isPrimary = false) => {
      if (!name.trim()) return
      setBusy(true); setError('')
      try {
        const manuals = rows.filter((r) => r.source === 'manual').map((r) => ({ personId: r.personId, personName: r.personName, isPrimary: isPrimary ? false : r.isPrimary, sortOrder: r.sortOrder }))
        manuals.push({ personId: name.trim(), personName: name.trim(), isPrimary, sortOrder: manuals.length })
        const res = await call('/assignments/set', { caseId, assignments: manuals })
        setRows(res.assignments || []); setName('')
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-assignments-panel': true },
      h('h4', null, '承办律师指派（主办/协办）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '律师姓名', value: name, onChange: (e) => setName(e.target.value), style: control }),
        button('添加协办', () => { void addMember(false) }, busy || !name.trim()),
        button('设为主办', () => { void addMember(true) }, busy || !name.trim()),
        button('刷新', () => { void load() }, busy)),
      h('ul', null, rows.map((r) => h('li', { key: `${r.source}:${r.personId}` }, `${r.personName} · ${r.isPrimary ? '主办' : '协办'} · 来源：${r.source === 'contract' ? '合同' : '手工'} · 序 ${r.sortOrder}`))))
  }

  function PropertyCluesPanel({ subjectKind = 'case_party', subjectId = '', caseId = '' } = {}) {
    const [clues, setClues] = useState([])
    const [clueType, setClueType] = useState('bank')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      try {
        const res = await call(`/parties/clues?subjectKind=${encodeURIComponent(subjectKind)}&subjectId=${encodeURIComponent(subjectId)}`)
        setClues(res.clues || [])
      } catch (e) { setError(e.message) }
    }
    const create = async () => {
      setBusy(true); setError('')
      try { await call('/parties/clues/create', { subjectKind, subjectId, caseId, clueType }); await load() }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-property-clues-panel': true },
      h('h4', null, '财产线索（五类）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('select', { value: clueType, onChange: (e) => setClueType(e.target.value), style: control },
          [['bank', '银行账户'], ['alipay', '支付宝'], ['wechat', '微信'], ['real_estate', '不动产'], ['other', '其他']].map(([k, l]) => h('option', { key: k, value: k }, l))),
        button('新建线索', () => { void create() }, busy || !subjectId),
        button('刷新', () => { void load() }, busy)),
      h('ul', null, clues.map((c) => h('li', { key: c.id }, `${c.clueType} · ${c.status === 'unverified' ? '待核验' : c.status} · 附件 ${c.attachments?.length || 0}`))))
  }

  function WorkflowStageBar({ caseId, initialWorkflow, onSaveStage } = {}) {
    const [wf, setWf] = useState(initialWorkflow || null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const suggest = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { setWf(await call(`/workbench/workflow-suggest?id=${encodeURIComponent(caseId)}`)) }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const options = [['intake', '接案'], ['filing', '立案中'], ['arbitration', '仲裁中'], ['awaiting_hearing', '待开庭'], ['trial', '审理中'], ['mediated', '已调解'], ['appeal_window', '上诉期'], ['appeal', '二审中'], ['retrial', '再审中'], ['execution', '执行中'], ['closed', '已结案']]
    return h('div', { 'data-workflow-stage-bar': true },
      h('strong', null, `工作流阶段：${wf?.label || '未确定'}${wf?.locked ? '（已锁定）' : ''}`),
      wf?.clue && h('span', { style: { marginLeft: 8 } }, wf.clue),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' } },
        h('select', { value: wf?.stage || '', onChange: (e) => onSaveStage?.(e.target.value, wf?.locked), style: control },
          options.map(([k, l]) => h('option', { key: k, value: k }, l))),
        button('按材料重新推断', () => { void suggest() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  function InsightsPanel() {
    const [snap, setSnap] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      setBusy(true); setError('')
      try { setSnap(await call('/insights')) } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const exportMd = () => {
      if (!snap?.markdown) return
      const blob = new Blob([snap.markdown], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `insights-${snap.asOf || 'snapshot'}.md`; a.click()
      URL.revokeObjectURL(url)
    }
    return h('section', { 'data-insights-panel': true },
      h('h4', null, '律师洞察看板（仅集中度候选标签）'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('刷新洞察', () => { void load() }, busy),
        button('导出 Markdown', exportMd, !snap?.markdown)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      snap && h('div', null,
        h('p', null, `时点 ${snap.asOf} · 样本 ${snap.total} 件 · ${snap.note}`),
        h('p', null, `金额（整分）：合计 ${snap.amounts?.totalCents}（${snap.amounts?.note}）`),
        h('p', null, `未采集指标：${(snap.missing || []).join('、')}`)))
  }

  function EnforcementPanel({ caseId } = {}) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { setData(await call(`/enforcement?caseId=${encodeURIComponent(caseId)}`)) }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const syncDeadlines = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { await call('/enforcement/sync-deadlines', { caseId }); await load() }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-enforcement-panel': true },
      h('h4', null, '强制执行全流程'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('刷新执行台账', () => { void load() }, busy),
        button('同步期限', () => { void syncDeadlines() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      data && h('p', null, `执行依据 ${data.titles?.length || 0}（可申请 ${data.summary?.enforceableTitles || 0}）· 金钱义务 ${data.summary?.moneyObligations || 0} · 非金钱义务 ${data.summary?.nonMoneyObligations || 0} · 措施 ${data.summary?.totalMeasures || 0}`))
  }

  function OaWorkflowPanel({ api: requestApi, caseId = '', retainerId = '' } = {}) {
    const call = requestApi || api
    const [action, setAction] = useState('create-draft')
    const [site, setSite] = useState('default')
    const [previewData, setPreviewData] = useState(null)
    const [jobs, setJobs] = useState([])
    const [selectedCaseType, setSelectedCaseType] = useState('')
    const [selectedClientId, setSelectedClientId] = useState('')
    const [selectedGuid, setSelectedGuid] = useState('')
    const [selectedRevision, setSelectedRevision] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const loadJobs = async () => {
      try {
        const res = await call('/oa/jobs/list' + (caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''))
        setJobs(res.jobs || [])
      } catch (e) { setError(e.message) }
    }
    const doPreview = async () => {
      setError(''); setNotice('')
      try {
        const res = await call('/oa/preview', { action, caseId, retainerId, site })
        setPreviewData(res)
      } catch (e) { setError(e.message) }
    }
    const createAndConfirm = async () => {
      if (!previewData?.snapshotHash) return
      setError(''); setNotice('')
      try {
        const created = await call('/oa/jobs', { action, caseId, retainerId, site, selectedClientId, selectedGuid, selectedRevision: selectedRevision ? Number(selectedRevision) : undefined })
        await call('/oa/jobs/confirm', {
          id: created.job.id,
          expectedSnapshotHash: previewData.snapshotHash,
          selectedCaseType: selectedCaseType || undefined,
          selectedClientId: selectedClientId || undefined,
          selectedGuid: selectedGuid || undefined,
          selectedRevision: selectedRevision ? Number(selectedRevision) : undefined,
        })
        setNotice(`已提交任务 ${created.job.id}`)
        await loadJobs()
      } catch (e) { setError(e.message) }
    }
    const cancel = async (id) => {
      setError('')
      try { await call('/oa/jobs/cancel', { id }); await loadJobs() } catch (e) { setError(e.message) }
    }
    const pendingVerify = jobs.filter((j) => j.status === 'pending_verify')
    return h('section', { 'data-p11-w54-oa-panel': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '律所 OA（草稿 / 字段同步 / 盖章归档 / 利冲预检）'),
      h('p', { role: 'note', style: { color: color.muted } }, '对外法院提交须在 OA/官方界面人工完成。凭据仅存本机钥匙串。'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('select', { value: action, onChange: (e) => { setAction(e.target.value); setPreviewData(null) }, style: control },
          h('option', { value: 'create-draft' }, '立案草稿（create-draft）'),
          h('option', { value: 'sync-fields' }, '合同三字段同步（sync-fields）'),
          h('option', { value: 'lookup-case-guid' }, '案号查 GUID（只读）'),
          h('option', { value: 'stamp-archive' }, '盖章与归档（stamp-archive）'),
          h('option', { value: 'open-oa' }, '半自动打开 OA（open-oa）'),
          h('option', { value: 'conflict-check' }, '利冲预检（conflict-check）')),
        h('input', { value: site, onChange: (e) => setSite(e.target.value), placeholder: '站点标识', style: control }),
        button('预览确认快照（零写入）', doPreview),
        button('刷新任务列表', loadJobs)),
      previewData && h('div', { 'data-oa-preview': true, style: { padding: 8, background: color.card, borderRadius: 6, marginBottom: 8 } },
        h('p', null, `快照哈希：${String(previewData.snapshotHash || '').slice(0, 12)} · 缺项：${(previewData.snapshot?.missingFields || []).join('、') || '无'}`),
        previewData.snapshot?.requiresCaseTypeSelection && h('label', null, '案型（必选）：',
          h('input', { value: selectedCaseType, onChange: (e) => setSelectedCaseType(e.target.value), placeholder: 'civil_first 等', style: control })),
        previewData.snapshot?.requiresClientSelection && h('label', null, '客户候选（必选）：',
          h('select', { value: selectedClientId, onChange: (e) => setSelectedClientId(e.target.value), style: control },
            h('option', { value: '' }, '请选择'),
            (previewData.snapshot.clientCandidates || []).map((c) => h('option', { key: c.id, value: c.id }, `${c.name} (${c.idNumber || c.id})`)))),
        previewData.snapshot?.requiresGuidSelection && h('label', null, 'GUID 候选（必选）：',
          h('select', { value: selectedGuid, onChange: (e) => setSelectedGuid(e.target.value), style: control },
            h('option', { value: '' }, '请选择'),
            (previewData.snapshot.guidCandidates || []).map((g) => h('option', { key: g.guid, value: g.guid }, `${g.caseNo || ''} ${g.guid}`)))),
        previewData.snapshot?.requiresRevisionSelection && h('label', null, '上传文书 revision（必选）：',
          h('input', { type: 'number', value: selectedRevision, onChange: (e) => setSelectedRevision(e.target.value), style: control })),
        button('确认并执行', createAndConfirm)),
      pendingVerify.length > 0 && h('div', { 'data-oa-pending-verify': true, style: { padding: 8, border: `1px solid ${color.danger}`, borderRadius: 6, marginBottom: 8 } },
        h('strong', null, `待核清单（${pendingVerify.length}）：响应不明，严禁自动重发`),
        pendingVerify.map((j) => h('p', { key: j.id }, `${j.id} · ${j.action} · ${j.error?.message || 'pending_verify'}`))),
      jobs.length > 0 && h('ul', { 'data-oa-job-list': true },
        jobs.map((j) => h('li', { key: j.id },
          `${j.id} · ${j.action} · ${j.status}${j.fallbackMode ? `（可转 ${j.fallbackMode}）` : ''} `,
          j.receipt && h('span', null, '回执已记录 '),
          ['waiting_confirm', 'queued', 'running'].includes(j.status) && button('取消', () => cancel(j.id))))),
      notice && h('p', { role: 'status' }, notice),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  /* ── P12-W50（A0101/A0118/A0181/A1010/A1011/G014）：项目/matter 工作区 6 组件 ── */
  function ProjectFoldersTree({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [folders, setFolders] = useState([])
    const [docs, setDocs] = useState([])
    const [title, setTitle] = useState('')
    const [docId, setDocId] = useState('')
    const [docRev, setDocRev] = useState('1')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      setError('')
      try {
        const [fRes, dRes] = await Promise.all([
          call(`/nonlit/projects/folders/tree?project_id=${encodeURIComponent(projectId)}`),
          call(`/nonlit/projects/documents/list?project_id=${encodeURIComponent(projectId)}`),
        ])
        setFolders(fRes.folders || [])
        setDocs(dRes.documents || [])
      } catch (e) { setError(e.message) }
    }
    const addFolder = async () => {
      if (!projectId || !title.trim()) return
      setError('')
      try { await call('/nonlit/projects/folders/create', { project_id: projectId, title: title.trim() }); setTitle(''); await load() }
      catch (e) { setError(e.message) }
    }
    const linkDoc = async () => {
      if (!projectId || !docId.trim()) return
      setError('')
      try { await call('/nonlit/projects/documents/link', { project_id: projectId, document_id: docId.trim(), document_revision: Number(docRev) || 1 }); setDocId(''); await load() }
      catch (e) { setError(e.message) }
    }
    const copyDoc = async (sourceId) => {
      setError('')
      try { await call('/nonlit/projects/documents/copy', { project_id: projectId, document_id: sourceId }); await load() }
      catch (e) { setError(e.message) }
    }
    const moveFolder = async (folderId, parentId) => {
      setError('')
      try { await call('/nonlit/projects/folders/move', { id: folderId, parent_id: parentId || null }); await load() }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-folders': true },
      h('h4', null, '项目资料夹与文书空间'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { value: title, onChange: (e) => setTitle(e.target.value), placeholder: '新资料夹名', style: control }),
        button('新建资料夹', addFolder),
        button('刷新', load)),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { value: docId, onChange: (e) => setDocId(e.target.value), placeholder: '关联 documentId', style: control }),
        h('input', { type: 'number', value: docRev, onChange: (e) => setDocRev(e.target.value), style: { ...control, width: 72 } }),
        button('关联现文书', linkDoc)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, folders.map((f) => h('li', { key: f.id },
        f.title, ' ',
        h('select', { value: f.parent_id || '', onChange: (e) => moveFolder(f.id, e.target.value), style: control },
          h('option', { value: '' }, '顶层'),
          folders.filter((o) => o.id !== f.id).map((o) => h('option', { key: o.id, value: o.id }, `移入 ${o.title}`)))))),
      h('ul', null, docs.map((d) => h('li', { key: d.id },
        `${d.document_id} r${d.document_revision} [${d.link_kind === 'copied' ? '独立副本' : '关联'}] `,
        d.link_kind === 'linked' && button('复制为独立稿', () => copyDoc(d.document_id))))))
  }

  function P12W50ProjectThreadsPanel({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [threads, setThreads] = useState([])
    const [threadId, setThreadId] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try { const res = await call(`/nonlit/projects/threads/list?project_id=${encodeURIComponent(projectId)}`); setThreads(res.threads || []) }
      catch (e) { setError(e.message) }
    }
    const attach = async () => {
      if (!projectId || !threadId.trim()) return
      try { await call('/nonlit/projects/threads/attach', { project_id: projectId, thread_id: threadId.trim() }); setThreadId(''); await load() }
      catch (e) { setError(e.message) }
    }
    const detach = async (tid) => {
      try { await call('/nonlit/projects/threads/detach', { project_id: projectId, thread_id: tid }); await load() }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-threads': true },
      h('h4', null, '项目对话（关联 Pi 会话）'),
      h('div', { style: { display: 'flex', gap: 6, marginBottom: 6 } },
        h('input', { value: threadId, onChange: (e) => setThreadId(e.target.value), placeholder: '现有 threadId', style: control }),
        button('关联当前会话', attach),
        button('刷新', load)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, threads.map((t) => h('li', { key: t.id },
        `${t.thread_id} · 引用 ${(t.selected_refs || []).length} `,
        button('取消关联', () => detach(t.thread_id))))))
  }

  function MatterContextForm({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [ctxView, setCtxView] = useState(null)
    const [jurisdictions, setJurisdictions] = useState('')
    const [playbookId, setPlaybookId] = useState('')
    const [posture, setPosture] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try {
        const res = await call(`/nonlit/projects/context?project_id=${encodeURIComponent(projectId)}`)
        setCtxView(res)
        setJurisdictions((res.effective?.jurisdictions || []).join(','))
        setPlaybookId(res.effective?.playbookId || '')
        setPosture(res.effective?.posture || '')
      } catch (e) { setError(e.message) }
    }
    const save = async () => {
      if (!projectId) return
      setError('')
      try {
        const res = await call('/nonlit/projects/context', {
          project_id: projectId,
          context: { jurisdictions: jurisdictions.split(',').map((s) => s.trim()).filter(Boolean), playbookId: playbookId.trim(), posture },
        })
        setCtxView(res)
      } catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-context': true },
      h('h4', null, 'Matter 上下文'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('input', { value: jurisdictions, onChange: (e) => setJurisdictions(e.target.value), placeholder: '法域（逗号分隔）', style: control }),
        h('input', { value: playbookId, onChange: (e) => setPlaybookId(e.target.value), placeholder: 'playbookId', style: control }),
        h('select', { value: posture, onChange: (e) => setPosture(e.target.value), style: control },
          h('option', { value: '' }, '默认姿态'),
          h('option', { value: 'client-favorable' }, 'client-favorable'),
          h('option', { value: 'balanced' }, 'balanced'),
          h('option', { value: 'conservative' }, 'conservative')),
        button('读取', load),
        button('保存覆盖', save)),
      ctxView && h('p', { style: { color: color.muted } },
        `继承字段：${Object.entries(ctxView.inherited || {}).filter(([, v]) => v).map(([k]) => k).join('、') || '无'} · 覆盖字段：${Object.entries(ctxView.overridden || {}).filter(([, v]) => v).map(([k]) => k).join('、') || '无'}`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  function ProjectWorkspacePanel({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [ws, setWs] = useState(null)
    const [rid, setRid] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try { setWs(await call(`/nonlit/projects/workspace?project_id=${encodeURIComponent(projectId)}`)) }
      catch (e) { setError(e.message) }
    }
    const saveDeliv = async () => {
      if (!projectId || !rid.trim()) return
      try { await call('/nonlit/projects/workspace/save', { project_id: projectId, resource_kind: 'deliverable', resource_id: rid.trim() }); setRid(''); await load() }
      catch (e) { setError(e.message) }
    }
    const archive = async () => {
      if (!projectId) return
      try { await call('/nonlit/projects/workspace/archive', { project_id: projectId }); await load() }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-workspace': true },
      h('h4', null, 'AI 事务工作区（资料 / 成品 / 会话）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('input', { value: rid, onChange: (e) => setRid(e.target.value), placeholder: '成品 docs ID', style: control }),
        button('保存为成品', saveDeliv),
        button('归档工作区（不删原件）', archive),
        button('刷新', load)),
      ws && h('p', null, `状态：${ws.archive_status} · 资料 ${ws.materials?.length || 0} · 成品 ${ws.deliverables?.length || 0} · 会话 ${ws.threads?.length || 0}`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }

  function ProjectWorkbenchTab({ api: requestApi, projectId } = {}) {
    return h('div', { 'data-p12-w50-workbench': true, style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
      h('div', null,
        h(MatterContextForm, { api: requestApi, projectId }),
        h(ProjectFoldersTree, { api: requestApi, projectId })),
      h('div', null,
        h(P12W50ProjectThreadsPanel, { api: requestApi, projectId }),
        h(ProjectWorkspacePanel, { api: requestApi, projectId })))
  }

  function CaseDocDrawer({ caseId, documents = [], error = '', onNavigateApplication } = {}) {
    const [open, setOpen] = useState(false)
    const triggerRef = useRef(null)
    const close = () => { setOpen(false); triggerRef.current?.focus?.() }
    return h('div', { 'data-p12-w50-doc-drawer': true },
      h('button', { type: 'button', ref: triggerRef, onClick: () => setOpen((v) => !v), style: control }, open ? '收起文档抽屉' : `文档抽屉（${documents.length}）`),
      open && h('aside', { role: 'region', 'aria-label': '案件文档抽屉', style: { border: `1px solid ${color.border}`, padding: 10, marginTop: 6, background: color.card } },
        button('关闭', close),
        error && h('p', { role: 'alert', style: { color: color.danger } }, error),
        h('ul', null, documents.map((d) => h('li', { key: `${d.id}:${d.revision || 1}` },
          button(`${d.title || d.id} r${d.revision || 1}`, () => onNavigateApplication?.({ caseId, documentId: d.id, revision: d.revision || 1 })))))))
  }

  // P11-W55 追加（A0418/A0422）：法院送达与在线立案两区
  function CourtDeliveryPanel({ api: requestApi, caseId = '' } = {}) {
    const call = requestApi || api
    const [smsText, setSmsText] = useState('')
    const [notices, setNotices] = useState([])
    const [selected, setSelected] = useState(null)
    const [dryRunPlan, setDryRunPlan] = useState(null)
    const [error, setError] = useState('')
    const load = async () => {
      try {
        const res = await call('/incoming-notices/list')
        setNotices(res.notices || [])
      } catch (e) { setError(e.message) }
    }
    const submitSms = async () => {
      setError('')
      try {
        const res = await call('/incoming-notices', { rawSms: smsText })
        setSelected(res.notice)
        setSmsText('')
        await load()
      } catch (e) { setError(e.message) }
    }
    const claim = async (id, cid) => {
      setError('')
      try { const res = await call('/incoming-notices/claim', { id, caseId: cid || caseId }); setSelected(res.notice); await load() }
      catch (e) { setError(e.message) }
    }
    const runDryRun = async (id) => {
      setError('')
      try { setDryRunPlan(await call('/incoming-notices/dry-run', { id })) }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [])
    return h('section', { 'data-p11-w55-court-delivery': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '法院送达（解析 / 候选 / 逐链接下载 / 归档 partial / dry-run 恢复）'),
      h('p', { role: 'note', style: { color: color.muted } }, '未认案列表仅显示本人提交；短信接收时间与法律送达认定分列显示，归档与通知状态独立呈现。'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('textarea', { value: smsText, onChange: (e) => setSmsText(e.target.value), placeholder: '粘贴法院送达短信原文', rows: 2, style: { ...control, flex: 1 } }),
        button('解析并登记', submitSms)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, notices.map((n) => h('li', { key: n.id },
        `${n.id} · ${n.status} · 归档=${n.archiveStatus} · 通知=${n.notificationStatus} · 接收 ${n.receivedAt} · 送达认定 ${n.legalServiceConfirmed ? '已确认' : '待核定'} `,
        button('查看', () => setSelected(n)),
        button('dry-run 恢复预览', () => runDryRun(n.id))))),
      selected && h('div', { 'data-court-delivery-detail': true, style: { marginTop: 8 } },
        h('p', null, `案号：${(selected.parsed?.caseNumbers || []).join('、') || '未识别'} · 缺失附件：${(selected.archiveMissingItems || []).join('、') || '无'}`),
        (selected.candidates || []).map((c) => h('div', { key: c.caseId },
          `${c.title || c.caseId}（${(c.reasons || []).join('，')}）`,
          button('确认归属本案', () => claim(selected.id, c.caseId))))),
      dryRunPlan && h('pre', { 'data-court-delivery-dryrun': true, style: { fontSize: 11 } }, JSON.stringify(dryRunPlan.plan || [], null, 2)))
  }

  function CourtFilingPanel({ api: requestApi, caseId = '' } = {}) {
    const call = requestApi || api
    const [filingType, setFilingType] = useState('civil')
    const [jobs, setJobs] = useState([])
    const [receiptNo, setReceiptNo] = useState('')
    const [captchaAnswer, setCaptchaAnswer] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      try { const res = await call('/court-filing/jobs'); setJobs(res.jobs || []) }
      catch (e) { setError(e.message) }
    }
    const confirmReceipt = async (id) => {
      setError('')
      try { await call('/court-filing/jobs/confirm-manual', { id, receiptNo }); setReceiptNo(''); await load() }
      catch (e) { setError(e.message) }
    }
    const submitCaptcha = async (j) => {
      setError('')
      try { await call('/court-filing/jobs/captcha', { id: j.id, round: j.captchaRound, answer: captchaAnswer }); setCaptchaAnswer(''); await load() }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [])
    return h('section', { 'data-p11-w55-court-filing': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '人民法院在线服务 · 在线立案批填'),
      h('p', { role: 'note', style: { color: color.muted } }, '请在官方界面完成送达地址、签章与最终提交；未提交状态不显示回执或立案成功宣称。'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('select', { value: filingType, onChange: (e) => setFilingType(e.target.value), style: control },
          h('option', { value: 'civil' }, '民事一审（6 步）'),
          h('option', { value: 'execution' }, '申请执行（5 步）')),
        button('刷新立案任务', load)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, jobs.map((j) => h('li', { key: j.id },
        `${j.id} · ${j.filingType} · ${j.status} · 签章调用=${j.sealCallCount} · 提交=${j.submitted ? '已人工登记回执' : '未提交'} `,
        j.captchaPending && h('span', null,
          h('input', { value: captchaAnswer, onChange: (e) => setCaptchaAnswer(e.target.value), placeholder: `第 ${j.captchaRound} 轮验证码`, style: control }),
          button('提交验证码', () => submitCaptcha(j))),
        j.status === 'preview' && h('span', null,
          h('input', { value: receiptNo, onChange: (e) => setReceiptNo(e.target.value), placeholder: '人工登记官方回执号', style: control }),
          button('登记回执', () => confirmReceipt(j.id)),
          button('释放浏览器', () => call('/court-filing/jobs/release-browser', { id: j.id }).then(load))),
        j.status === 'running' && button('取消', () => call('/court-filing/jobs/cancel', { id: j.id }).then(load))))))
  }

  /* ── P12-W51（A0605/A0610/A0595/A0658）：案件绑定问答、产出版本链、路由确认卡与庭审模拟面板 ── */
  function CaseQaPanel({ caseId, threads = [], coverage = null, onNewQa, onClear } = {}) {
    return h('section', { 'data-p12-w51-case-qa': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, `案件绑定问答 · ${caseId || ''}`),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        button('发起新问答', () => onNewQa?.(caseId)),
        button('清除本案问答映射', () => onClear?.(caseId))),
      coverage && h('div', { 'data-coverage-summary': true, style: { fontSize: 12 } },
        `已覆盖 ${coverage.included ?? 0} · 未覆盖 ${coverage.truncatedUnread ?? 0} · 首块节选：${coverage.firstTruncated ? '是' : '否'} · OCR 部分：${(coverage.partial || []).length} · 过期：${(coverage.stale || []).length}`),
      h('ul', null, threads.map((t) => h('li', { key: t.threadId || t.id }, `${t.threadId}（引用 ${(t.selectedRefs || []).length} 条）`))))
  }
  function OutputsChainPanel({ outputs = [], onSupersede, onAdopt } = {}) {
    return h('section', { 'data-p12-w51-outputs-chain': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, '技能产出版本链'),
      outputs.length === 0
        ? h('p', null, '暂无技能产出记录。')
        : h('ul', null, outputs.map((o) => h('li', { key: o.id, 'data-output-depth': o.depth },
          h('strong', null, `[${o.chainKind} · d${o.depth}] ${o.skillName}@${o.skillVersion}`),
          h('span', { style: { marginLeft: 8, fontSize: 12 } }, `doc:${o.docId}@r${o.docRevision} · ${o.superseded ? '已作废（保留引用）' : o.confirmState}`),
          h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
            !o.superseded && button('作废', () => onSupersede?.(o.id)),
            button('采纳', () => onAdopt?.(o.id)))))))
  }
  function RoutingConfirmCard({ candidates = [], fixedCaseId = '', onConfirm, onReject } = {}) {
    if (fixedCaseId) {
      return h('div', { 'data-p12-w51-routing-fixed': true, style: { fontSize: 12, padding: 6 } }, `本会话已绑定案件：${fixedCaseId}`)
    }
    return h('div', { 'data-p12-w51-routing-card': true, role: 'region', 'aria-label': '案件路由确认', style: { border: `1px solid ${color.border}`, padding: 8, borderRadius: 6 } },
      h('strong', null, '请确认是否绑定候选案件（未确认前不会注入候选案材料）：'),
      h('ul', null, candidates.slice(0, 5).map((c) => h('li', { key: c.caseId, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } },
        h('span', null, `${c.caseNo || c.caseId} · ${c.party || '—'} · 分数 ${c.score}（${(c.matchedFields || []).join(',')}）`),
        button('确认绑定', () => onConfirm?.(c.caseId)),
        button('拒绝', () => onReject?.(c.caseId))))))
  }
  function SimulationPanel({ assets = [], sessions = [], onInstall, onStart, onPause, onResume, onEnd } = {}) {
    return h('section', { 'data-p12-w51-simulation': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, '庭审三角色模拟（私密模拟隔离面未就绪，仅禁工具）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        button('安装三角色预设', () => onInstall?.()),
        ['courtroom-plaintiff', 'courtroom-judge', 'courtroom-defendant'].map((slug) =>
          button(`启动 ${slug}`, () => onStart?.({ roleSlug: slug, stage: '举证质证' })))),
      h('div', { style: { fontSize: 12 } }, `已安装角色：${assets.map((a) => `${a.slug}${a.customized ? '(已自定义跳过覆盖)' : ''}`).join('、') || '无'}`),
      h('ul', null, sessions.map((s) => h('li', { key: s.id },
        `${s.stage} · ${s.roleSlug} · ${s.status}（可见 ${(s.visibleRefs || []).length} 条）`,
        s.status === 'active' && button('暂停', () => onPause?.(s.id)),
        s.status === 'paused' && button('继续', () => onResume?.(s.id)),
        s.status !== 'ended' && button('结束', () => onEnd?.(s.id))))))
  }

  // P05-W22 追加（A0231/A0608/K0438）：卷页检索命中行、grounded 净化提示、非诉项目选稿/线程与导出底稿入口
  function EvidenceSearchHitRow({ hit, onJump } = {}) {
    if (!hit) return null
    const range = hit.physicalPageRange
      ? `第 ${hit.physicalPageRange.firstPage}${hit.physicalPageRange.lastPage !== hit.physicalPageRange.firstPage ? `–${hit.physicalPageRange.lastPage}` : ''} 页`
      : '无页范围（未建立页卡索引）'
    const typeLabel = { title: '标题命中', fulltext: '全文命中（不代表全卷已读）', pageCard: '页卡理解命中' }[hit.hitType] || hit.hitType
    return h('div', { 'data-p05-w22-hit': hit.sourceId || '', style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
      h('strong', null, `${hit.evidence?.name || hit.sourceId || ''} · r${hit.revision || 1}`),
      h('span', { style: { marginLeft: 8, color: color.muted } }, `${hit.volumeId ? `卷宗 ${hit.volumeId} · ` : ''}${range} · ${typeLabel}`),
      hit.staleRevisionNotice && h('p', { role: 'note', style: { color: color.danger, margin: '2px 0' } }, hit.staleRevisionNotice),
      hit.quote && h('p', { style: { margin: '2px 0', color: color.muted } }, hit.quote),
      button('回原页查看', () => onJump?.({ sourceId: hit.sourceId, revision: hit.revision, volumeId: hit.volumeId, firstPage: hit.physicalPageRange?.firstPage || 1, lastPage: hit.physicalPageRange?.lastPage || 1 })))
  }

  function GroundedSanitizePanel({ result, enabled = true, onToggle } = {}) {
    return h('section', { 'data-p05-w22-grounded': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 8, marginTop: 8 } },
      h('label', null,
        h('input', { type: 'checkbox', checked: enabled, onChange: (e) => onToggle?.(e.target.checked) }),
        ' 启用 grounded 块净化（跨案/伪块/旧版/读失败自动剥锚）'),
      result && h('div', { style: { marginTop: 6, fontSize: 12 } },
        h('p', null, `状态：${result.status} · 保留 ${result.keptIds?.length || 0} · 剥离 ${result.stripped?.length || 0} · 待核 ${result.needsReviewIds?.length || 0}`),
        (result.stripped || []).length > 0 && h('ul', null, result.stripped.map((s) => h('li', { key: s.id }, `已剥离 ${s.id}：${s.reason}`)))))
  }

  function ProjectDocsChatPanel({ api: requestApi, projectId, onExportDraft } = {}) {
    const call = requestApi || api
    const [docs, setDocs] = useState([])
    const [threads, setThreads] = useState([])
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      setError('')
      try {
        const [dRes, tRes] = await Promise.all([
          call(`/nonlit/projects/documents/list?project_id=${encodeURIComponent(projectId)}`),
          call(`/nonlit/projects/threads/list?project_id=${encodeURIComponent(projectId)}`),
        ])
        setDocs(dRes.documents || [])
        setThreads(tRes.threads || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [projectId])
    return h('section', { 'data-p05-w22-project-chat': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 8, marginTop: 8 } },
      h('h4', null, '项目已选文稿与关联线程（仅在本项目内可读）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('p', null, `已选文稿 ${docs.length} 份 · 关联线程 ${threads.length} 条`),
      threads.map((t) => h('div', { key: t.thread_id, style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('span', null, t.thread_id),
        button('导出底稿', () => onExportDraft?.(t.thread_id)))))
  }

  /* ── P13-W53（A0416）：立案环境一键检测与修复页签（仅环境面，不含自动网上立案执行） ── */
  function CourtFilingEnvTab({ api: requestApi = api } = {}) {
    const [report, setReport] = useState(null)
    const [jobs, setJobs] = useState([])
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    const load = async (force = false) => {
      try {
        const [r, j] = await Promise.all([requestApi(force ? '/court-filing/report?force=1' : '/court-filing/report'), requestApi('/court-filing/env-jobs')])
        setReport(r)
        setJobs(Array.isArray(j?.jobs) ? j.jobs : [])
      } catch (e) { setErr(e?.message || '读取环境报告失败') }
    }
    useEffect(() => { void load(false) }, [])
    const missingKeys = (report?.components || []).filter((c) => c.status !== 'ok').map((c) => c.key)
    const handleRepair = async () => {
      setBusy(true); setErr('')
      try {
        await requestApi('/court-filing/install', { components: missingKeys })
        await load(true)
      } catch (e) { setErr(e?.message || '修复启动失败') } finally { setBusy(false) }
    }
    const handleCancel = async (jobId) => {
      try { await requestApi('/court-filing/cancel', { jobId }); await load(false) } catch (e) { setErr(e?.message || '取消失败') }
    }
    return h('section', { 'data-p13-w53-filing-env': true, style: { border: `1px solid ${color.border}`, padding: 12, borderRadius: 6 } },
      h('h3', null, '立案环境体检与一键修复'),
      err && h('p', { role: 'alert', style: { color: color.danger } }, err),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('重新检测', () => void load(true), busy),
        report?.verdict === 'repairable' && button('一键修复缺失组件', () => void handleRepair(), busy)),
      report && h('table', { style: { width: '100%', fontSize: 12, marginBottom: 8 } },
        h('tbody', null, (report.components || []).map((c) => h('tr', { key: c.key, 'data-component-key': c.key },
          h('td', null, c.label),
          h('td', null, c.status === 'ok' ? 'ok' : c.status === 'missing' ? '缺失' : '失败'),
          h('td', null, c.detail || '—'))))),
      jobs.length > 0 && h('div', { 'data-p13-w53-jobs': true, style: { fontSize: 12 } },
        jobs.slice(0, 10).map((j) => h('div', { key: j.id, style: { borderTop: `1px solid ${color.border}`, padding: '4px 0' } },
          h('strong', null, `${j.component} · ${j.status === 'interrupted' ? '应用重启中断，可复跑续补' : j.status}`),
          j.status === 'running' && button('取消安装', () => void handleCancel(j.id)),
          j.lines && h('pre', { style: { margin: '4px 0', whiteSpace: 'pre-wrap' } }, j.lines)))),
      h('p', { role: 'note', style: { fontSize: 12, color: color.muted, marginTop: 8 } },
        '环境就绪仅代表本机运行面可用；法院登录与填单执行未启用（自动网上立案不在产品范围）'))
  }

  /* ── P05-W58（A0378/A0379）：元典被执行人 P1/P2 调查区块 ── */
  function YuandianInvestigationPanel({ caseId, api: requestApi = api } = {}) {
    const call = requestApi || api
    const [status, setStatus] = useState(null)
    const [selectedIds, setSelectedIds] = useState([])
    const [err, setErr] = useState('')
    const load = async () => {
      if (!caseId) return
      try {
        const res = await call('/execution-investigation/yuandian/status?caseId=' + encodeURIComponent(caseId))
        setStatus(res)
      } catch (e) { setErr(e?.message || '读取调查状态失败') }
    }
    useEffect(() => { void load() }, [caseId])
    const hints = status?.run?.pendingHints || []
    const toggle = (id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
    const continueP2 = async () => {
      setErr('')
      try {
        await call('/execution-investigation/yuandian/p2', { caseId, runId: status?.run?.stage === 'P2' ? status.run.id : undefined, selectedHintIds: selectedIds })
        setSelectedIds([])
        await load()
      } catch (e) { setErr(e?.message || '继续深挖失败') }
    }
    return h('section', { 'data-p05-w58-yuandian': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginTop: 10 } },
      h('h4', null, '被执行人调查 · P1 风险评估与 P2 多轮深挖'),
      err && h('p', { role: 'alert', style: { color: color.danger } }, err),
      status?.stale && h('p', { role: 'alert', style: { color: color.danger } }, '委托人或材料版本已变更，旧报告只读不冒当前。'),
      status?.run && h('div', { style: { fontSize: 12 } },
        h('p', null, `阶段 ${status.run.stage} · 第 ${status.run.round} 轮 · 状态 ${status.run.status} · 调用 ${status.run.callsUsed}/${status.run.maxCalls} · 费用 ${status.run.costTotal} · 停止原因 ${status.run.stopReason || '—'}`),
        status.run.reportDocId && h('p', null, `报告版本：${status.run.reportDocId}@r${status.run.reportDocRevision || 1}`),
        status.run.failures?.length > 0 && h('p', { style: { color: color.danger } }, `失败端点：${status.run.failures.map((f) => `${f.endpoint}(${f.error})`).join('、')}（不得视为未发现）`),
        hints.length > 0 && h('div', null,
          h('strong', null, `待选深挖线索（dig_hints，${hints.length} 条）`),
          hints.map((hint) => h('label', { key: hint.id, style: { display: 'block', fontSize: 12 } },
            h('input', { type: 'checkbox', checked: selectedIds.includes(hint.id), onChange: () => toggle(hint.id) }),
            `[${hint.kind}] ${hint.target} — ${hint.reason}`)),
          button('按所选线索继续深挖（P2）', () => void continueP2(), !selectedIds.length))),
      h('p', { role: 'note', style: { fontSize: 12, color: color.muted, marginTop: 6 } },
        '本报告含原件定位和未覆盖范围，不称全无风险；自然人无身份证接口仅标覆盖限制与疑似同名。'))
  }

  /* ── P02-W53（A0461/A0462）：邮件模板选择器与文本块插入器 ── */
  function renderMailTemplatePicker({ templates = [], onSelect } = {}) {
    return h('div', { 'data-p02-w53-mail-template-picker': true, style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      (Array.isArray(templates) ? templates : []).map((tpl) => h('button', {
        key: tpl.id,
        type: 'button',
        onClick: () => onSelect?.(tpl),
      }, tpl.name || tpl.id)))
  }
  function renderTextBlockInsert({ blocks = [], onInsert } = {}) {
    return h('div', { 'data-p02-w53-case-text-block-insert': true, style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      (Array.isArray(blocks) ? blocks : []).map((b) => h('button', {
        key: b.id,
        type: 'button',
        onClick: () => onInsert?.(b),
      }, `${b.folder ? b.folder + '/' : ''}${b.name}`)))
  }

  /* ── P10-W58（A0919）：单卷设密状态行（已设/未设/需输入三态 + 显式授权设置入口） ── */
  function VolumePasswordRow({ volumeId = '', state = 'unset', error = '', onSetPassword } = {}) {
    const label = state === 'set' ? '已设' : state === 'input_required' ? '需输入' : '未设'
    return h('div', { 'data-p10-w58-volume-password': volumeId || '1', 'data-state': state, style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h('span', null, `卷宗密码状态：${label}`),
      h('button', { type: 'button', onClick: () => onSetPassword?.(volumeId) }, '设置密码'),
      error && h('span', { role: 'alert' }, error))
  }

  export { renderTelemetrySection, renderAiReviewList, AnalysisOverviewPanel, EventStreamList, PreparationChecklist, CaseApplication, applyCaseUpdateList, buildReferenceFreshness, verifyReferenceFreshness, ReferenceFreshnessBar, resolveOpinionSource, locateOpinionSourceTarget, EvidenceConfirmDialog, EvidenceConfirmAction, QuickSearchPanel, IntentSuggestBar, ContractsTab, SupplementaryPanel, FolderBindingPanel, ScanSessionPanel, ArchivePanel, ClosingPanel, ReviewSignoffPanel, MatterGatePanel, TeamPanel, CaseAccessPanel, MaterialsTab, VolumePanel, TagFilterBar, BundleMergeDialog, CourtsAdminPanel, ConflictScanPanel, ClientProfileExtraFields, CrossCaseContactSearch, VendorsPanel, DemoSeedCard, CaseRecoveryDialog, ContactImportEntry, OaImportPanel, CaseMetaExtraFields, AssignmentsPanel, PropertyCluesPanel, WorkflowStageBar, InsightsPanel, EnforcementPanel, OaWorkflowPanel, ProjectWorkbenchTab, ProjectFoldersTree, P12W50ProjectThreadsPanel, MatterContextForm, ProjectWorkspacePanel, CaseDocDrawer, CourtDeliveryPanel, CourtFilingPanel, CaseQaPanel, OutputsChainPanel, RoutingConfirmCard, SimulationPanel, EvidenceSearchHitRow, GroundedSanitizePanel, ProjectDocsChatPanel, CourtFilingEnvTab, YuandianInvestigationPanel, renderMailTemplatePicker, renderTextBlockInsert, VolumePasswordRow }
