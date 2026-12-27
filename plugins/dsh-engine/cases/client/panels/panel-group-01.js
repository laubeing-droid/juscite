/* Extracted panel module: panel-group-01.js */
import { React, api, button, color, control, downloadContractFile, h, leadCell, ocrRow, ocrText, useEffect, useState } from './shared-ui.js'

const IMPORT_REASONS={hidden:'隐藏项',depth:'第三层及以下',reserved:'保留目录',link:'链接或重解析点',unsupported:'非支持文档',batch_limit:'超出单批 100 件，待续批',oversize:'超过 20 MiB',unreadable:'无法读取',unlisted:'无法列目录',copy_failed:'写入失败，待重试',already_imported:'已入案，不重复',target_changed:'案内副本已变更或缺失，请核对'}
const REAGG_STATUS={done:'完成',failed:'失败',aborted:'取消',draft:'草稿'}
const CONTRACT_LABELS={terms:'关键条款',obligations:'义务台账',cp:'CP 清单'}
const CONTRACT_TAGS={legal:'法律',commercial:'商业',operational:'运营'}
const contractChoice=(label,value,change,entries,busy)=>h('label',null,label,' ',h('select',{value,disabled:busy,style:control,onChange:e=>change(e.target.value)},
  h('option',{value:''},'请选择'),entries.map(([key,name])=>h('option',{key,value:key},name))))
function ImportBatchSection({plan,busy,onCommit,onContinue}) {
    return h('div',{'data-folder-batch':true},
      h('strong',null,plan.folderPath,plan.caseId?' · '+plan.caseId:' · 新案'),
      h('p',null,'清单 '+plan.total+' 项 · '+(plan.planToken?'本批拟导入 '+plan.count:'本批实际导入 '+plan.imported)+' · 跳过 '+plan.skipped.length+' · 失败 '+plan.failed.length+' · 待续批 '+plan.remaining),
      plan.unknown>0&&h('p',{role:'alert'},'存在不可枚举目录或路径，各计一项，内容数量未知。请核权后重扫。'),
      h('div',{style:{maxHeight:260,overflow:'auto'}},h('table',{'aria-label':'目录逐项结果'},
        h('thead',null,h('tr',null,['来源','状态','去向或原因'].map(t=>h('th',{key:t},t)))),
        h('tbody',null,plan.items.map(row=>h('tr',{key:row.path},
          h('td',null,row.path),
          h('td',null,row.status==='accepted'?(plan.planToken?'拟入案':'已入案'):row.status==='failed'?'失败':'跳过'),
          h('td',null,IMPORT_REASONS[row.reason],row.error&&' · '+row.error,row.updated&&' · 来源已改版，另存新副本',row.name&&' → evidence/'+row.name)))))),
      plan.warnings.map((note,i)=>h('p',{key:i},note)),
      plan.planToken?button(plan.caseId?'确认续入本案':'确认导入并建案',onCommit,!!busy||!plan.count)
        :button(plan.remaining?'继续下一批':plan.failed.length?'重试失败项':'重扫文件变更',onContinue,!!busy))
  }
export function AnalysisTools({refresh}) {
    const [health,setHealth]=useState(null),[folder,setFolder]=useState(''),[plan,setPlan]=useState(null)
    const [preview,setPreview]=useState(null),[model,setModel]=useState(''),[result,setResult]=useState(null)
    const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState('')
    async function action(task,fn){setBusy(task);setError('');setMessage('');try{await fn()}catch(e){setError(e.message)}finally{setBusy('')}}
    const analyze='/analysis/reaggregate'
    return h('details',{style:{margin:'12px 0'}},
      h('summary',null,'案件工具 · 目录导入、数据体检与画像重聚合'),
      h('p',null,'先查看清单再确认。每批最多 100 件，单件 ≤ 20 MiB；导入根目录和下一级的 PDF、DOC、DOCX、XLS、XLSX、TXT。隐藏（点开头）、案内保留目录、第三层及以下文件只列名，目录链接不跟随。'),
      h('input',{style:control,placeholder:'本机材料目录',value:folder,disabled:!!busy,onChange:e=>{setFolder(e.target.value);setPlan(null);setMessage('');setError('')}}),
      button('预览导入',()=>action('plan',async()=>{setPlan(null);setPlan(await api('/import/plan',{folderPath:folder.trim()}))}),!!busy||!folder.trim()),
      plan&&h(ImportBatchSection,{plan,busy,
        onCommit:()=>action('import',async()=>{
          const value=await api('/import/commit',{folderPath:plan.folderPath,planToken:plan.planToken,previousToken:plan.previousToken,caseId:plan.caseId})
          setMessage((value.alreadyCommitted?'已导入，未重复建案':'本批已登记')+' · '+value.caseId);setPlan(value);await refresh()
        }),
        onContinue:()=>action('continue',async()=>setPlan(await api('/import/plan',{folderPath:plan.folderPath,caseId:plan.caseId,previousToken:plan.previousToken})))}),
      h('hr'),button('数据体检',()=>action('read',async()=>{setHealth(null);setHealth(await api('/analysis/db-health'))}),!!busy),
      health&&h('div',null,h('p',null,health.scope),h('ul',null,Object.entries(health.tables).map(([name,n])=>h('li',{key:name},name+' · '+(n??'未建表'))))),
      button('全案重聚合',()=>action('preview',async()=>{setResult(null);setPreview(null);const value=await api(analyze,{});if(!value.available)throw Error(value.reason);setPreview(value)}),!!busy),
      preview&&h('div',null,
        h('p',null,preview.cases+' 件可访问在办案。将对其中 '+preview.willCallModel+' 件调用模型，可能发送案件材料至服务商并产生费用。'),
        h('input',{style:control,placeholder:'确认使用的模型 ID',disabled:!!busy,value:model,onChange:e=>setModel(e.target.value)}),
        button('确认调用模型',()=>action('batch',async()=>{
          const value=await api(analyze,{caseIds:preview.caseIds,confirm:true,model:model.trim()})
          if(!value.available)throw Error(value.reason);setResult(value);setPreview(null)
        }),!!busy||!model.trim()||!preview.cases),
        busy==='batch'&&button('停止重聚合',async()=>{try{await api(analyze,{cancel:true});setMessage('停止请求已发送，等待结果')}catch(e){setError(e.message)}})),
      result&&h('div',null,h('p',null,(result.cancelled?'已停止':'已结束')+' · '+result.results.length+'/'+result.total+' 件，完成 '+result.done+' 件，失败 '+result.failed+' 件'),
        h('ul',null,result.results.map(row=>h('li',{key:row.id},row.caseId+' · '+REAGG_STATUS[row.status]+(row.error?' · '+row.error:'')+' · 费用 '+(row.cost==null?'未知':JSON.stringify(row.cost)))))),
      message&&h('p',{role:'status'},message),error&&h('p',{role:'alert'},error))
  }
async function fetchContractWithDocs(id) {
    const result=await api('/contracts?contractId='+encodeURIComponent(id))
    const path='/v1/dsh/plugin-api/api/juscite-docs/documents?caseId='+encodeURIComponent(result.contract.caseId)
    const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(path,'GET')
    const docs=JSON.parse(response.body||'{}')
    if(!response.ok)throw new Error(docs.error||'同案材料不可用')
    return {result,documents:docs.documents}
  }
function ContractRows({kind,table,rows,local,busy,onEditCell,onPreview,onTask}) {
    return h('table',{style:{borderCollapse:'collapse',width:'100%'},'aria-label':CONTRACT_LABELS[kind]},
      h('thead',null,h('tr',null,table.columns.map(label=>h('th',{key:label,style:leadCell},label)))),
      h('tbody',null,rows.map(({row,index})=>h('tr',{key:index},row.cells.map((cell,column)=>{
        const location=(kind==='terms'&&column===2)||(kind==='obligations'&&column===7)||(kind==='cp'&&column===1)
        const readOnly=location||kind==='cp'&&[0,3].includes(column)||kind==='obligations'&&[0,1,10].includes(column)
        return h('td',{key:column,style:leadCell},location?
          row.refs.map((ref,i)=>button(ref.title+' r'+ref.revision+' '+ref.clause,()=>onPreview(kind,ref),busy,{key:i})):
          readOnly?cell:h('textarea',{rows:2,'aria-label':table.columns[column]+' '+(index+1),value:cell,disabled:busy,onChange:e=>onEditCell(kind,index,column,e.target.value)}),
          kind==='terms'&&column===0&&h('div',null,CONTRACT_TAGS[row.tag]),
          kind==='terms'&&column===1&&h('small',null,row.materialMissing?'重大缺项，待核':row.inference?'推断，待核':'材料记载值'),
          kind==='obligations'&&column===2&&table.status==='confirmed'&&!local&&button('人工转待办',()=>onTask(index),busy))
      })))))
  }
function ContractSubtable({kind,table,local,tag,setTag,executed,busy,sources,onGenerate,onSave,onDownload,onEditCell,onPreview,onTask}) {
    const rows=(local?.rows||table.rows).map((row,index)=>({row,index})).filter(item=>kind!=='terms'||!tag||item.row.tag===tag)
    const categories=kind==='cp'?Map.groupBy(rows,item=>item.row.category):null
    const tableProps=items=>({kind,table,rows:items,local,busy,onEditCell,onPreview,onTask})
    return h('section',{style:{marginTop:24},'data-contract-subtable':kind},h('h3',null,CONTRACT_LABELS[kind]),
      h('p',null,local?'未保存草稿':table.status==='confirmed'?'已人工确认':'Draft'),
      kind==='terms'&&contractChoice('筛选条款',tag,setTag,Object.entries(CONTRACT_TAGS),busy),
      kind==='obligations'&&!executed&&h('p',{role:'note'},'Draft — not confirmed as executed'),
      h('div',{className:'nonlit-actions'},button('用方法生成',()=>onGenerate(kind),busy||!sources.length),
        button('存入本合同',()=>onSave(kind),busy||(!local&&!table.revision)),
        button('确认',()=>onSave(kind,true),busy||!!local||!table.revision||table.status==='confirmed'),
        button('导出',()=>onDownload(kind),busy||!!local||!table.revision)),
      rows.length?h('div',{style:{overflowX:'auto'}},categories?[...categories].map(([category,items])=>h('div',{key:category},h('h4',null,category),h(ContractRows,tableProps(items)))):h(ContractRows,tableProps(rows))):
        h('p',null,kind==='terms'&&tag?'此类无已提取条款，待核材料。':'暂无子表记录。'),
      kind==='obligations'&&table.keyDates.length>0&&h('div',null,h('h4',null,'Key Dates · '+table.zone),
        h('ul',null,table.keyDates.map((item,i)=>h('li',{key:i},item.highlight?h('mark',null,item.date+' · 90 日内'):item.date,
          ' · '+item.kind+' · '+table.rows[item.index].cells[2]+(item.past?' · 已过':'')+(item.basis?' · '+item.basis:''))))))
  }
function ContractSourcesBar({materials,sources,setSources,materialId,version,setVersion,zone,setZone,executed,setExecuted,busy,onSelectSource,onAddSource}) {
    return h('div',{style:{marginTop:16}},
      contractChoice('同案材料',materialId,onSelectSource,materials.map(item=>[item.id,item.title]),busy),
      h('label',null,'版本 ',h('input',{type:'number',min:1,value:version,onChange:e=>setVersion(e.target.value)})),
      button('加入本次材料',onAddSource,busy||!materialId||!version),
      h('ul',null,sources.map(ref=>h('li',{key:ref.materialId+':'+ref.revision},
        (materials.find(item=>item.id===ref.materialId)?.title||ref.materialId)+' r'+ref.revision,
        button('移除',()=>setSources(sources.filter(item=>item!==ref)),busy)))),
      h('label',null,'业务时区 ',h('input',{value:zone,onChange:e=>setZone(e.target.value)})),
      h('label',null,h('input',{type:'checkbox',checked:executed,onChange:e=>setExecuted(e.target.checked)}),'我已核实合同完成签署'))
  }
export function ContractTablesPanel() {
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
      const {result,documents}=await fetchContractWithDocs(id)
      setContract(result.contract);setTables(result.tables);setEdits({});setMaterials(documents)
      setSources(result.tables.obligations.sources||result.tables.terms.sources||result.tables.cp.sources||[])
      setExecuted(result.tables.obligations.executed);setZone(result.tables.obligations.zone);setMaterialId('');setVersion('');setSource(null)
    })
    const selectSource=id=>{setMaterialId(id);setVersion(String(materials.find(item=>item.id===id)?.revision||''))}
    const addSource=()=>{const revision=Number(version);if(materialId&&Number.isSafeInteger(revision)&&revision>=1&&!sources.some(ref=>ref.materialId===materialId&&ref.revision===revision))setSources([...sources,{materialId,revision}])}
    const generate=kind=>run(async()=>{
      const result=await api('/contracts/generate',{contractId:contract.id,kind,sources,zone,expectedRevision:tables[kind].revision})
      setEdits(current=>({...current,[kind]:{rows:result.rows,sources,zone,executed}}));setNotice(CONTRACT_LABELS[kind]+'已生成草稿，请核对并保存。')
    })
    const editCell=(kind,index,column,value)=>{
      const current=edits[kind]||{rows:tables[kind].rows,sources:tables[kind].sources,zone,executed}
      setEdits({...edits,[kind]:{...current,rows:current.rows.map((row,ri)=>ri===index?{...row,cells:row.cells.map((c,ci)=>ci===column?value:c)}:row)}})
    }
    const save=(kind,confirm=false)=>run(async()=>{
      if(confirm&&!window.confirm('确认已人工核对该子表及其原文版本？'))return
      const existing=tables[kind],pending=edits[kind]
      const input={contractId:contract.id,expectedRevision:existing.revision,confirm,...(confirm?{}:{rows:pending?.rows||existing.rows,sources:pending?.sources||existing.sources,zone,executed})}
      const result=await api('/contracts/'+kind+'/save',input)
      setTables(current=>({...current,[kind]:result.table}));setEdits(current=>{const next={...current};delete next[kind];return next})
      setNotice(CONTRACT_LABELS[kind]+(confirm?'已确认。':'草稿已保存。'))
    })
    const download=kind=>run(async()=>downloadContractFile((await api('/contracts/export',{contractId:contract.id,kind,expectedRevision:tables[kind].revision})).export))
    const preview=(kind,ref)=>run(async()=>{
      if(edits[kind]){setSource({title:ref.title,revision:ref.revision,quote:ref.quote});return}
      const result=await api('/contracts/tables/item?'+new URLSearchParams({contractId:contract.id,kind,materialId:ref.materialId,revision:ref.revision,offset:ref.offset}))
      setSource({title:result.source.title,revision:result.source.revision,quote:result.ref.quote,content:result.source.content})
    })
    const task=index=>run(async()=>{
      if(!window.confirm('把此已确认义务派为本案待办？'))return
      setNotice('已建立待办：'+(await api('/contracts/obligations/task',{contractId:contract.id,expectedRevision:tables.obligations.revision,index,confirmCreateTask:true})).task.title)
    })
    return h('div',{style:{padding:20},'data-contract-tables':true},
      h('h2',null,'合同子表'),error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
      contractChoice('交易',deal?.deal.id||'',chooseDeal,deals.map(item=>[item.id,item.title]),busy),
      deal&&contractChoice('合同',contract?.id||'',chooseContract,deal.contracts.map(item=>[item.id,item.name]),busy),
      contract&&h(React.Fragment,null,
        h(ContractSourcesBar,{materials,sources,setSources,materialId,version,setVersion,zone,setZone,executed,setExecuted,busy,onSelectSource:selectSource,onAddSource:addSource}),
        ...Object.keys(CONTRACT_LABELS).map(kind=>h(ContractSubtable,{key:kind,kind,table:tables[kind],local:edits[kind],tag,setTag,executed,busy,sources,onGenerate:generate,onSave:save,onDownload:download,onEditCell:editCell,onPreview:preview,onTask:task}))),
      source&&h('aside',{'aria-label':'原文定位'},h('h3',null,source.title+' r'+source.revision),
        button('关闭原文',()=>setSource(null)),h('blockquote',null,source.quote),
        source.content&&h('details',null,h('summary',null,'查看完整版本'),h('pre',{style:{whiteSpace:'pre-wrap'}},source.content))))
  }
export const PARTY_ROLES = [['CLIENT', '委托方'], ['OPPOSING_PARTY', '对方'], ['THIRD_PARTY', '第三人'], ['CO_LITIGANT', '共同诉讼人'], ['AGENT', '代理人'], ['WITNESS', '证人'], ['OTHER', '其他当事人']]
export const itemStatusNames = { queued: '排队', parsing: '解析中', recognizing: '识别中', done: '完成', partial: '部分完成', rejected: '拒绝', failed: '失败', cancelled: '已取消', interrupted: '已中断' }
export const engineNames = { local: '本机 Tesseract', 'pp-ocrv6': '本机 PP-OCRv6', 'user-endpoint': '自设服务', vision: '本机视觉模型' }
export const runningOcr = job => ['queued', 'running'].includes(job.status)
export const relativeMaterial = path => path && !/^(?:[\\/])|:|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)
export function ocrPages(value) {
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
export function OcrPage({ job, page, result, retry, disabled, caseId, wcall }) {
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
export function CleanPage({ item, call }) {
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
