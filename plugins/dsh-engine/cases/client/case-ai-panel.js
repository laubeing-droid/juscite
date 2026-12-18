/* P07-W07：案件 AI 分析与证据清单面板（举证/质证/深度取证/简报/五类产出/关键词建议/8 列目录导出）。
 * 只通过认证 runtimeRequest 调 cases 现有 api 与 docs 路由；所有 AI 结果展示为候选，
 * 模型自报 verified 不作绿标；不复制doc-heuristics Electron 主进程；不自动采纳/不自动收件。 */
import React from 'react'
const {createElement:h,useState,useEffect,useRef}=React
const box={border:'1px solid var(--ds-border)',borderRadius:8,padding:12,margin:'10px 0',overflowWrap:'anywhere'}
const bar={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}
const btn=(label,onClick,disabled=false,more={})=>h('button',{type:'button',onClick,disabled,style:{cursor:disabled?'default':'pointer',opacity:disabled?.55:1},...more},label)
const control={font:'inherit',border:'1px solid var(--ds-border)',borderRadius:6,padding:'6px 8px',minHeight:32}
const KIND_LABEL={timeline:'时间线',keyFacts:'关键事实',legalRelationship:'法律关系',disputeFocus:'争议焦点',claimBasis:'请求权基础'}
const STATUS_LABEL={pending:'待处理',running:'生成中',completed:'已完成',failed:'失败',cancelled:'已取消',skipped_fresh:'新鲜跳过',disabled:'已关闭',idle:'空闲'}
const TRAIT_LABEL={authenticity:'真实性',legality:'合法性',relevance:'关联性'}
const freshnessHints=f=>{
  if(!f||f.state!=='ok')return f?.state==='schema_error'?['schemaVersion 不受支持，不能当作当前完整研判']:[]
  const out=[]
  if(f.added?.length)out.push('新增 '+f.added.length+' 件')
  if(f.revised?.length)out.push('换 '+f.revised.length+' 版')
  if(f.removed?.length)out.push('移除 '+f.removed.length+' 件')
  if(f.corrected?.length)out.push('更正 '+f.corrected.length+' 条')
  if(f.outputsChanged?.length)out.push('关联产物变化 '+f.outputsChanged.length+' 项')
  if(f.pendingReview?.length)out.push('待人工复核 '+f.pendingReview.length+' 条')
  return out
}

export function BriefingCard({caseId,api}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const seq=useRef(0)
  const load=async()=>{
    const n=++seq.current
    try{const value=await api('/analysis/briefing',{caseId,action:'read'});if(n===seq.current)setData(value)}catch(e){if(n===seq.current)setError(e.message)}
  }
  useEffect(()=>{void load();return()=>{seq.current++}},[caseId])
  const act=async(fn,msg)=>{setBusy(true);setError('');setNotice('');try{const value=await fn();if(msg)setNotice(typeof msg==='function'?msg(value):msg);await load();return value}catch(e){setError(e.message)}finally{setBusy(false)}}
  const b=data?.briefing,f=data?.freshness
  const hints=freshnessHints(f)
  return h('section',{style:box,'aria-label':'案件简报','data-briefing-card':true},
    h('h3',null,'案件大脑简报'),
    error&&h('p',{role:'alert'},error),
    notice&&h('p',{role:'status'},notice),
    data&&h(React.Fragment,null,
      h('div',{style:bar},
        h('span',{'data-briefing-schema':b?.schemaVersion??'none'},b?('schemaVersion '+b.schemaVersion):'尚无简报'),
        h('span',{'data-briefing-fresh':String(Boolean(f?.fresh))},f?.state==='schema_error'?'schema 校验失败':f?.fresh?'新鲜':'待更新'),
        h('span',{'data-briefing-status':data.status?.status||'idle'},'状态：'+(STATUS_LABEL[data.status?.status]||data.status?.status||'空闲')+(data.status?.errorCode?'（'+data.status.errorCode+'）':'')),
        h('label',null,h('input',{type:'checkbox','data-briefing-auto':true,checked:Boolean(data.autoBriefEnabled),
          onChange:e=>act(()=>api('/analysis/briefing/auto',{caseId,enabled:e.target.checked}),v=>'自动简报开关：'+(v.autoBriefEnabled?'开':'关'))}),'每案自动更新'),
        btn('手动刷新简报',()=>act(()=>api('/analysis/briefing',{caseId,action:'build'}),'已发起手动刷新（不受自动开关限制）'),busy,{'data-briefing-build':true}),
        btn('取消生成',()=>act(()=>api('/analysis/briefing',{caseId,action:'cancel'}),'已请求取消'),busy,{'data-briefing-cancel':true}),
        btn('模拟解析完成',()=>act(()=>api('/analysis/briefing',{caseId,action:'parse-complete'}),'已排入防抖自动更新'),busy,{'data-briefing-parse':true})),
      hints.length>0&&h('ul',{'data-briefing-hints':true},hints.map((text,index)=>h('li',{key:index},text))),
      b?.unsupported&&h('p',{role:'alert'},'简报 schemaVersion 不受支持：不能误读为当前完整研判'),
      b?.content&&h('div',{'data-briefing-content':true},
        h('p',null,b.content.summary),
        (b.content.sections||[]).map((section,index)=>h('div',{key:index},h('strong',null,section.title),h('ul',null,(section.points||[]).map((point,i)=>h('li',{key:i},point))))))
    ))
}

export function SuggestionPanel({caseId,api}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const run=async(operation)=>{setBusy(true);setError('');setNotice('');try{return await operation()}catch(e){setError(e.message)}finally{setBusy(false)}}
  const load=()=>run(async()=>setData(await api('/evidence-suggestions/run',{caseId})))
  const adopt=item=>run(async()=>{
    const created=await api('/evidence-workbench/items',{caseId,action:'create',fid:item.materialId,name:item.name,content:item.sourceRefs?.[0]?.quote||'',purpose:item.factToProve})
    setNotice('已手工采用为待核证据记录 '+created.item.id+'（不自动收件）')
    await load()
  })
  return h('section',{style:box,'aria-label':'证据补件建议','data-suggestion-panel':true},
    h('h3',null,'证据结构化建议（关键词矩阵，候选不自动收件）'),
    h('div',{style:bar},
      btn('运行关键词建议',load,busy,{'data-suggestion-run':true}),
      data&&h('span',{'data-suggestion-mode':data.mode},data.mode==='llm'?'模型建议':'关键词矩阵'+(data.llm?.used===false?'（无 LLM：'+(data.llm?.reason||'未启用')+'）':''))),
    error&&h('p',{role:'alert'},error),
    notice&&h('p',{role:'status'},notice),
    data&&h(React.Fragment,null,
      data.llm?.truncation&&h('p',{'data-suggestion-truncation':true},'截断：已发送 '+data.llm.truncation.charsSent+' 字，省略 '+data.llm.truncation.charsOmitted+' 字，未覆盖材料 '+((data.llm.truncation.materialsOmitted||[]).length)+' 件'),
      (data.uncovered||[]).length>0&&h('p',{'data-suggestion-uncovered':true},'未覆盖材料：'+data.uncovered.map(u=>u.materialId+'('+u.reason+')').join('、')),
      (data.items||[]).map(item=>h('div',{key:item.id,style:{borderTop:'1px solid var(--ds-border)',padding:'6px 0'},'data-suggestion-card':item.ruleId},
        h('strong',null,item.name),' · '+item.category+' · 强度 '+item.strength+' · '+item.status,
        h('p',null,'待证：'+item.factToProve+'；补件说明：'+item.notes),
        h('p',{style:{color:'var(--ds-text-muted)'}},'出处：'+(item.sourceRefs||[]).map(ref=>ref.sourceId+' · r'+(ref.revision||'').slice(0,8)+' · 第'+ref.page+'页：'+ref.quote).join('；')),
        btn('采用为待核证据请求（需律师确认）',()=>adopt(item),busy||item.status!=='suggested',{'data-suggestion-adopt':item.id}))))
  )
}

export function AnalysisPanel({caseId,api,evidence=[]}) {
  const [plan,setPlan]=useState(null),[request,setRequest]=useState(null),[units,setUnits]=useState([]),[instruction,setInstruction]=useState('合并 1/2 并补关联性')
  const [preview,setPreview]=useState(null),[deep,setDeep]=useState(null),[depth,setDepth]=useState('deep')
  const [outputs,setOutputs]=useState(null),[kind,setKind]=useState('timeline'),[payload,setPayload]=useState('{"events":[{"date":"2026-01-01","text":"合成事件"}]}')
  const [purpose,setPurpose]=useState(null),[cat,setCat]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const timer=useRef(null)
  const act=async(fn,msg)=>{setBusy(true);setError('');setNotice('');try{const value=await fn();if(msg)setNotice(typeof msg==='function'?msg(value):msg);return value}catch(e){setError(e.message)}finally{setBusy(false)}}
  const loadOutputs=async()=>{try{setOutputs(await api('/analysis/outputs',{caseId,action:'list'}))}catch(e){setError(e.message)}}
  const loadUnits=async()=>{try{const value=await api('/analysis/cross-exam/plan',{caseId});setUnits(value.units||[])}catch(e){setError(e.message)}}
  useEffect(()=>{void loadOutputs();void loadUnits();return()=>{if(timer.current)clearTimeout(timer.current)}},[caseId])
  const poll=async requestId=>{
    for(let round=0;round<200;round++){
      const value=await api('/analysis/requests',{caseId,action:'get',requestId})
      setRequest(value.request)
      if(['completed','failed','cancelled'].includes(value.request.status))return value.request
      await new Promise(resolve=>{timer.current=setTimeout(resolve,120)})
    }
    throw new Error('生成任务尚未结束，请稍后查询')
  }
  const generateCatalog=()=>act(async()=>{
    const planned=plan||await api('/analysis/catalog/plan',{caseId});setPlan(planned)
    const started=await api('/analysis/catalog/generate',{caseId,planId:planned.planId})
    const done=await poll(started.request.id)
    setRequest(done)
    return done
  },done=>done.status==='completed'?'举证清单候选 '+(done.result.candidates||[]).length+' 条（阶段 '+Object.entries(done.phases?.phases||{}).map(([k,v])=>k+':'+v).join(' → ')+'）':('任务 '+done.status))
  const cancelRequest=id=>act(()=>api('/analysis/requests',{caseId,action:'cancel',requestId:id}),v=>'取消：'+v.request.status)
  const newVersion=kind==='timeline'?{events:[{date:'2026-01-01',text:'合成事件'}]}:
    kind==='keyFacts'?{facts:[{text:'合成关键事实'}]}:
    kind==='legalRelationship'?{relations:[{text:'合成法律关系'}]}:
    kind==='disputeFocus'?{issues:[{text:'合成争议焦点'}]}:
    {bases:[{text:'合成请求权基础'}]}
  const saveOutput=()=>act(async()=>{
    let body;try{body=JSON.parse(payload)}catch{body=newVersion(kind)}
    const saved=await api('/analysis/outputs',{caseId,action:'save',kind,payload:body})
    await loadOutputs();return saved
  },saved=>'已保存 '+saved.output.kind+' v'+saved.output.version)
  const generateCross=unit=>act(async()=>{
    const started=await api('/analysis/cross-exam/generate',{caseId,unitId:unit.unitId,expectedUnitRevision:unit.revision})
    const done=await poll(started.request.id);await loadUnits();return done
  },done=>done.status==='completed'?'质证意见候选已生成（'+(done.result.verification||'unverified')+'）':'任务 '+done.status)
  const revise=confirm=>act(async()=>{
    const value=await api('/analysis/cross-exam/revise',{caseId,instruction,confirm})
    setPreview(value.preview||value);if(confirm)await loadUnits();return value
  },value=>value.applied?'已应用 '+value.action:'已预览动作（未写入）')
  const runDeep=()=>act(async()=>{
    const ids=(evidence||[]).map(row=>row.id)
    const value=await api('/analysis/deep/run',{caseId,depth,materialIds:ids})
    setDeep(value.result);return value
  },value=>value.result.mode==='deep'?'deep 回读 '+value.result.coverage.blocksRead+'/'+value.result.coverage.totalBlocks+' 页块':'first-pass 摘要路径')
  const suggest=()=>act(async()=>{
    const first=(evidence||[])[0]
    if(!first)throw new Error('本案尚无材料')
    const value=await api('/analysis/purpose/suggest',{caseId,evidenceId:first.id,claim:'合成主张',stance:'原告代理人'})
    setPurpose(value);return value
  },value=>'证明目的与三性建议（候选）')
  const exportCatalog=()=>act(async()=>{
    const built=await api('/analysis/evidence-catalog',{caseId})
    setCat(built.catalog)
    const request=(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)
    const response=await request('/v1/dsh/plugin-api/api/juscite-docs/evidence-catalog','POST',JSON.stringify({caseId,catalog:built.catalog}))
    const result=JSON.parse(response.body||'{}')
    if(!response.ok||!result.ok)throw new Error(result.error||'证据目录出件未完成')
    const bytes=Uint8Array.from(atob(result.contentBase64),ch=>ch.charCodeAt(0))
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
    const link=document.createElement('a');link.href=url;link.download=result.filename;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
    return result
  },value=>'8 列证据目录已导出：'+value.filename+'（'+value.rows+' 项/'+value.groups+' 组）')
  const r=request?.result, phases=request?.phases?.phases||{}
  return h('section',{style:box,'aria-label':'AI 分析与证据生成','data-case-ai-panel':true},
    h('h3',null,'AI 分析与证据生成（候选草稿，须律师采纳）'),
    error&&h('p',{role:'alert'},error),
    notice&&h('p',{role:'status'},notice),
    h('div',{style:bar},
      btn('规划并生成举证清单',generateCatalog,busy,{'data-ai-catalog-generate':true}),
      request&&!['completed','failed','cancelled'].includes(request.status)&&btn('取消生成',()=>cancelRequest(request.id),busy,{'data-ai-cancel':request.id}),
      h('select',{style:control,'aria-label':'取证深度',value:depth,onChange:e=>setDepth(e.target.value),'data-ai-depth':true},
        h('option',{value:'deep'},'深度取证（回读原文页块）'),h('option',{value:'first-pass'},'快速摘要（first-pass）')),
      btn('运行取证分析',runDeep,busy,{'data-ai-deep-run':true}),
      btn('证明目的与三性建议',suggest,busy,{'data-ai-purpose-suggest':true}),
      btn('导出 8 列证据目录 Word',exportCatalog,busy,{'data-evidence-catalog-export':true})),
    plan&&h('div',{'data-ai-plan':true},
      h('p',null,'优先级：'+plan.priorities.map(p=>p.id+' '+p.label+'('+p.count+')').join(' · ')),
      h('p',null,'预算：'+plan.budget.estimated+'/'+plan.budget.limit+(plan.budget.ok?' 未超限':' 超限 '+plan.budget.overBy+'（不裁件，具名拒绝）')),
      h('ul',null,plan.index.map(row=>h('li',{key:row.materialId},row.name+' → '+row.priority+' · '+row.destination+(row.gapReason?'（'+row.gapReason+'）':''))))),
    request&&h('div',{'data-ai-request':request.id},
      h('p',null,'任务 '+request.status+' · 阶段 '+Object.entries(phases).map(([key,value])=>key+':'+value).join(' → ')),
      request.error&&h('p',{role:'alert'},request.error.code+': '+request.error.message)),
    r?.candidates&&h('div',{'data-ai-candidates':true},
      h('p',null,r.candidates.length+' 条候选（未采纳；模型自报 verified 不作绿标）'+(r.baselineStale?' · 基线已变，保候选不覆盖：'+(r.staleReasons||[]).join('、'):'')),
      r.candidates.map(item=>h('div',{key:item.id,style:{borderTop:'1px solid var(--ds-border)',padding:'4px 0'},'data-ai-candidate':item.materialId},
        h('strong',null,item.name),' · '+item.evidenceType+' · '+item.strength,
        h('p',null,'证明内容：'+item.content+'；证明目的：'+item.purpose+'；证明对象：'+item.proofObject),
        h('span',{'data-ai-candidate-verified':String(Boolean(item.verified))},item.verified?'已核验':'候选·未核验')))),
    h('h4',null,'质证意见（逐单元）'),
    h('div',{style:bar},
      h('input',{style:control,'aria-label':'对话修改指令',value:instruction,onChange:e=>setInstruction(e.target.value),'data-ai-revise-input':true}),
      btn('预览对话修改',()=>revise(false),busy,{'data-ai-revise-preview':true}),
      btn('确认应用修改',()=>revise(true),busy||!preview,{'data-ai-revise-confirm':true})),
    preview&&h('p',{'data-ai-revise-preview-info':true},'动作 '+preview.action+' · 稳定单元 ID：'+((preview.targetIds||[]).join('、')||'—')+(preview.dimensions?.length?' · 维度 '+preview.dimensions.map(d=>TRAIT_LABEL[d]||d).join('/'):'')),
    units.map(unit=>h('div',{key:unit.unitId,style:{borderTop:'1px solid var(--ds-border)',padding:'6px 0'},'data-ai-unit':unit.unitId},
      h('strong',null,'#'+unit.number+' '+unit.name+' · '+unit.purpose+' · r'+unit.revision+(unit.sourceChanged?'（来源已变）':'')),
      unit.opinion&&h('div',null,
        h('p',null,['authenticity','legality','relevance'].map(key=>TRAIT_LABEL[key]+'：'+(unit.opinion[key]?.opinion||'待补')+'（'+(unit.opinion[key]?.reason||'')+'）').join('；')),
        h('p',null,'核验状态：'+(unit.verification||'unverified')),
        (unit.references||[]).map((ref,index)=>h('p',{key:index},'引用：'+ref.materialId+' 第'+ref.page+'页 '+(ref.quote||'')+' · '+(ref.verification||'unverified')))),
      btn('生成该单元质证意见',()=>generateCross(unit),busy,{'data-ai-cross-generate':unit.unitId}))),
    deep&&h('div',{'data-ai-deep-result':true},
      h('p',null,(deep.mode==='deep'?'deep':'first-pass')+' · 块 '+deep.coverage.blocksRead+'/'+deep.coverage.totalBlocks+' · 有效引用 '+deep.coverage.validReferences+' · 完成 '+(deep.coverage.complete?'是':'否')),
      h('ul',null,deep.coverage.materials.map(item=>h('li',{key:item.materialId},item.materialId+' · '+item.status+(item.reason?'（'+item.reason+'）':'')+' · 读 '+item.readPages+'/'+item.totalPages+(item.omittedPages?.length?' · 省略 '+item.omittedPages.join(','):'')))),
      deep.items.map((item,index)=>h('div',{key:index},h('strong',null,item.kindLabel+' · '+item.kind),h('p',null,item.text),
        (item.references||[]).map((ref,i)=>h('p',{key:i},ref.blockId+'：'+ref.quote+'（'+ref.verification+'）')),item.unanchored&&h('span',null,'无出处（unanchored）')))),
    purpose&&h('div',{'data-ai-purpose-result':true},
      h('p',null,'摘要：'+purpose.result.summary),
      h('p',null,'证明目的建议：'+(purpose.result.purposeSuggestions||[]).join(' / ')),
      h('p',null,['authenticity','legality','relevance'].map(key=>TRAIT_LABEL[key]+'：'+purpose.result[key].opinion+'（'+purpose.result[key].reason+'）').join('；')),
      h('p',null,'候选状态：'+(purpose.result.candidate?'候选待采纳':'')+' · 采纳只改 purpose 不改原文')),
    h('h4',null,'五类分析产出（版本化）'),
    h('div',{style:bar},Object.entries(KIND_LABEL).map(([key,label])=>btn(label,()=>{setKind(key);setPayload(JSON.stringify(newVersion(key)))},busy,{key,'data-ai-output-tab':key,'aria-pressed':kind===key}))),
    h('div',{style:bar},
      h('textarea',{rows:3,style:{...control,minWidth:260},value:payload,onChange:e=>setPayload(e.target.value),'data-ai-output-payload':true}),
      btn('保存当前类型新版本',saveOutput,busy,{'data-ai-output-save':true})),
    outputs&&(outputs.outputs||[]).map(row=>h('div',{key:row.kind,'data-ai-output-kind':row.kind},
      h('strong',null,KIND_LABEL[row.kind]||row.kind),'：'+(row.latest?'最新 v'+row.latest.version+'（'+row.latest.createdAt+'）':'暂无'),
      h('span',{'data-ai-output-versions':true},' · 版本 '+row.versions.map(v=>'v'+v.version).join('/')),
      row.latest&&h('div',null,JSON.stringify(row.latest.payload).slice(0,200)),
      row.latest&&(row.latest.payload?.events||row.latest.payload?.facts||row.latest.payload?.relations||row.latest.payload?.issues||row.latest.payload?.bases||[]).map((item,index)=>h('p',{key:index},
        (item.anchors||[]).length?item.anchors.map((anchor,i)=>h('a',{key:i,href:'#block-'+anchor.blockId,'data-ai-anchor':anchor.blockId,title:anchor.verification},'['+(anchor.verification==='verified'?'已核验':'未核验')+'] 第'+anchor.page+'页')).join(' '):null,
        (item.anchors||[]).length===0?'（无出处 unanchored）':'')))),
    cat&&h('p',{'data-evidence-catalog-result':true},'目录快照：'+cat.rows.length+' 项 · '+cat.groups.length+' 组 · 附件 '+cat.attachments.length+' 件'))
}

export function CaseAiAnalysisPanels(props){
  return h(React.Fragment,null,
    h(AnalysisPanel,props),
    h(BriefingCard,{caseId:props.caseId,api:props.api}),
    h(SuggestionPanel,{caseId:props.caseId,api:props.api}))
}
export default CaseAiAnalysisPanels
