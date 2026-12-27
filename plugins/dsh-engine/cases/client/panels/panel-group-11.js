/* Extracted panel module: panel-group-11.js */
import { ASSESS_KIND_NAMES, ASSESS_STATUS_NAMES, FACE_NAMES, FOUR_STATE_NAMES } from './panel-group-10.js'
import { METHOD_REFS, api, button, color, control, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

const pasteBar=(ariaLabel,placeholder,label,onApply,paste,setPaste,busy)=>h('div',{className:'nonlit-actions'},
  h('textarea',{'aria-label':ariaLabel,rows:4,placeholder,value:paste,onChange:e=>setPaste(e.target.value),style:{...control,flex:'1 1 320px'}}),
  button(label,onApply,busy,{'data-assessments-apply':true}))
const renderTriageDetail=(result,p)=>h('div',{'data-triage-detail':true},
  h('h3',null,'逐活动四态'),h('p',{className:'nonlit-muted'},'PROCEED 只有 lawBasis 全部已核才认定；house 无触发但法律 mandatory 保持 mandatory；政策更新不自动合法化。'),
  (result.activities||[]).map(activity=>h('div',{key:activity.activityId,style:{borderTop:'1px solid var(--ds-border)',padding:'8px 0'}},
    h('strong',null,activity.activityId),h('span',{style:{marginLeft:8}},FOUR_STATE_NAMES[activity.fourState]||activity.fourState),
    activity.mandatory&&h('span',{'data-triage-mandatory':activity.activityId,style:{marginLeft:8,border:'1px solid var(--ds-border)',borderRadius:4,padding:'1px 6px',fontSize:12}},'法律 mandatory（保持）'),
    activity.fourState==='NEEDS_INFO'?h('p',{role:'note','data-triage-needs-info':activity.activityId,style:{border:'1px solid #b8860b',color:'#8a6d3b',borderRadius:4,padding:'4px 8px'}},activity.needsInfo||'缺源待核；不认定可进行。'):null,
    h('p',{className:'nonlit-muted'},'触发依据：'+((activity.triggers||[]).map(t=>t.ref||t.quote||JSON.stringify(t)).join('；')||'house 无触发')),
    h('p',{className:'nonlit-muted'},'法律依据：'+((activity.lawBasis||[]).map(b=>`${b.documentId}${b.revision?' rev '+b.revision:''}${b.asOf?' @'+b.asOf:''}${b.verified?'（已核）':'（未核·灰标）'}`).join('；')||'未登记法源')),
    h('p',{className:'nonlit-muted'},'依据核验：'+(activity.lawBasisChecked?'全部已核':'存在未核项')))),
  pasteBar('分诊结构 JSON 回填','把侧会话产出的 activities 结构 JSON 粘贴到这里回填','回填分诊结构',()=>{const parsed=p.parsePaste();p.applyStructure('triage',{activities:parsed.activities??[]})},p.paste,p.setPaste,p.busy))
const renderMonitorDetail=(result,coverage,p)=>h('div',{'data-sweep-detail':true},
  h('h3',null,'漂移扫描覆盖面'),result.note&&h('p',{'data-sweep-note':true,role:'status'},result.note),
  result.blockersNote&&h('p',{role:'note',style:{color:color.danger}},result.blockersNote),
  h('p',{className:'nonlit-muted'},'覆盖日期不冒充覆盖面；失败面持续列未覆盖，不前移已审状态。'),
  h('ul',null,Object.entries(FACE_NAMES).map(([face,label])=>{const state=coverage.faces?.[face];return h('li',{key:face,'data-sweep-face':face},label+'：'+(state?({success:'成功',fail:'失败',unconfigured:'未配置'})[state.lastResult]+'（'+state.lastAt+'）':'未覆盖'))})),
  (coverage.sweeps||[]).map((sweep,i)=>h('p',{key:i,className:'nonlit-muted'},`第 ${i+1} 次扫描（${sweep.at} · ${sweep.mode==='advisable'?'ADVISABLE':'REQUIRED'}）${sweep.artifactId?`产物 ${sweep.artifactId}${sweep.revision?' rev '+sweep.revision:''}`:'无新产物'}：`+(sweep.faces||[]).map(f=>f.name+'='+f.result).join('、'))),
  pasteBar('漂移扫描结构 JSON 回填','粘贴 sweep 结构 JSON（mode/faces/artifactId/revision）','回填扫描记录',()=>{const parsed=p.parsePaste();p.applyStructure('sweep',{mode:parsed.mode??'required',faces:parsed.faces??[],artifactId:parsed.artifactId??'',revision:parsed.revision??null})},p.paste,p.setPaste,p.busy))
const renderDiffDetail=(result,p)=>h('div',{'data-diff-detail':true},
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
  pasteBar('diff 结构 JSON 回填','粘贴 diff 结构 JSON（rules/policyIndex）','回填对照结果',()=>{const parsed=p.parsePaste();p.applyStructure('diff',{rules:parsed.rules??[],policyIndex:parsed.policyIndex??{state:'missing'}})},p.paste,p.setPaste,p.busy))
const renderSyllogismDetail=(selected,result,p)=>h('div',{'data-syllogism-detail':true},
  h('h3',null,'三段论四步'),h('p',null,'争点：'+(result.issue||'未登记')),
  result.majorPremise&&h('p',null,'大前提（规则与解释）：'+result.majorPremise),
  h('h4',null,'小前提（事实与涵摄）'),h('p',{className:'nonlit-muted'},'事实来源：材料载明/当事人陈述/裁判已认定/律师判断 分字段。'),
  h('ul',null,((result.minorPremise||{}).facts||[]).map(fact=>h('li',{key:fact.factId},fact.factId+'（'+({document:'材料载明',statement:'当事人陈述',adjudicated:'裁判已认定',counsel:'律师判断'})[fact.sourceType]+'）'))),
  h('ol',null,((result.minorPremise||{}).elements||[]).map((element,i)=>h('li',{key:i,'data-syllogism-element':element.element},
    element.element+'：'+(element.subsumption||'未涵摄')+(element.balancing?'（需权衡 balancing——开放性标准，不称数学证明）':''),
    h('p',{className:'nonlit-muted'},'证据样本：'+(element.factIds.join('、')||'无——争议/缺证，不强行判满足')+'；法源：'+element.ruleSource+(element.asOf?' @'+element.asOf:''))))),
  result.conclusion?h('p',{'data-syllogism-conclusion':true},'结论：'+result.conclusion):h('p',{className:'nonlit-muted','data-syllogism-no-conclusion':true},result.balancingNote||'结论待律师权衡后填写；本面不代出。'),
  h('h4',null,'弱点清单 weakLinks'),((result.weakLinks||[]).length?h('ul',null,(result.weakLinks||[]).map((link,i)=>h('li',{key:i},(link.element||'')+'：'+(link.reason||'')))):h('p',{className:'nonlit-muted'},'无已登记弱点。')),
  pasteBar('三段论结构 JSON 回填','粘贴侧会话结构 JSON（issue/majorPremise/facts/elements/conclusion）','回填三段论结构',()=>{const parsed=p.parsePaste();p.applyStructure('syllogism',{issue:parsed.issue??selected.title,majorPremise:parsed.majorPremise??'',facts:parsed.facts??[],elements:parsed.elements??[],conclusion:parsed.conclusion??'',weakLinks:parsed.weakLinks??[]})},p.paste,p.setPaste,p.busy))
const renderRegulationDetail=(result,p)=>h('div',{'data-regulation-detail':true},
  h('h3',null,'实施步骤时间线'),
  result.pendingNote&&h('p',{role:'note','data-regulation-pending':true,style:{border:'1px solid #b8860b',color:'#8a6d3b',borderRadius:4,padding:'4px 8px'}},result.pendingNote),
  h('ol',null,((result.steps||[]).length?(result.steps||[]):[]).map((step,i)=>h('li',{key:i,'data-regulation-step':step.step},(step.step==='drafted'?'起草':step.step==='announced_draft'?'拟公告':'发布')+(step.date?' · '+step.date:'')+(step.evidence?' · 证据：'+(step.evidence.filename||step.evidence.documentId)+(step.evidence.revision?' rev '+step.evidence.revision:''):(step.step==='announced_draft'?' · 已拟公告待实施证据':' · 无证据'))))),
  !(result.steps||[]).length&&h('p',{className:'nonlit-muted'},'尚无实施步骤。'),
  h('h4',null,'职工异议（原文与处理）'),
  (result.objections||[]).length?(result.objections||[]).map((objection,i)=>h('div',{key:i,'data-regulation-objection':i,style:{borderTop:'1px solid var(--ds-border)',padding:'6px 0'}},h('p',null,'异议原文：',h('q',null,objection.originalText)),h('p',{className:'nonlit-muted'},'处理记录：'+(objection.handling||'待处理（不生成同意签名或会议记录）')))):h('p',{className:'nonlit-muted'},'未登记异议。'),
  h('h4',null,'产物'),p.docxResult&&h('p',{'data-regulation-docx':true},'制度修订稿 DOCX：'+p.docxResult.path),p.csvPath&&h('p',{'data-regulation-csv':true},'实施索引 CSV：'+p.csvPath),
  h('div',{className:'nonlit-form',style:{marginTop:10}},h('label',null,'制度修订稿全文（生成 DOCX 用）',h('textarea',{'aria-label':'制度修订稿全文',rows:4,value:p.docxText,onChange:e=>p.setDocxText(e.target.value),style:{...control,width:'100%'}}))),
  h('div',{className:'nonlit-actions'},button('生成制度修订稿 DOCX',p.generateDocx,p.busy||!p.docxText.trim(),{'data-regulation-docx-btn':true,style:p.busy||!p.docxText.trim()?{...primaryControl,opacity:.55}:primaryControl}),button('导出实施索引 CSV',p.exportCsv,p.busy,{'data-regulation-csv-btn':true})))
function renderAssessmentForm({ form, setForm, materials, methodLine, busy, save }) {
  const setInputRow=(index,key,value)=>setForm(current=>({...current,inputs:current.inputs.map((row,i)=>i===index?{...row,[key]:value}:row)}))
  return h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();save()}},
    h('div',{className:'nonlit-fields'},
      h('label',null,'评估类别',h('select',{'aria-label':'评估类别',value:form.kind,onChange:e=>setForm({...form,kind:e.target.value})},Object.entries(ASSESS_KIND_NAMES).map(([v,l])=>h('option',{key:v,value:v},l)))),
      h('label',null,'评估标题',h('input',{'aria-label':'评估标题',required:true,value:form.title,onChange:e=>setForm({...form,title:e.target.value})}))),
    methodLine,
    h('p',{className:'nonlit-muted'},'输入材料行（documentId/revision/label；未核引用按 UNKNOWN 待核显示，不阻断登记）：'),
    form.inputs.map((row,index)=>h('div',{key:index,style:{display:'flex',gap:8,alignItems:'center',margin:'6px 0',flexWrap:'wrap'}},
      h('select',{'aria-label':'第'+(index+1)+'行材料类型',value:row.type,onChange:e=>setInputRow(index,'type',e.target.value)},[['material','材料'],['policy','政策'],['rule','法源'],['assessment','既有评估']].map(([v,l])=>h('option',{key:v,value:v},l))),
      materials.length?h('select',{'aria-label':'第'+(index+1)+'行从证据带出',value:'',onChange:e=>{const m=materials.find(x=>x.id===e.target.value);if(m){setInputRow(index,'documentId',m.id);setInputRow(index,'label',m.name||'')}}},h('option',{value:''},'从证据列表带出…'),materials.map(m=>h('option',{key:m.id,value:m.id},m.name||m.fileName))):null,
      h('input',{'aria-label':'第'+(index+1)+'行documentId',placeholder:'documentId / 材料 ID',style:{...control,flex:'1 1 180px'},value:row.documentId,onChange:e=>setInputRow(index,'documentId',e.target.value)}),
      h('input',{'aria-label':'第'+(index+1)+'行revision',type:'number',min:1,placeholder:'revision',style:{...control,maxWidth:100},value:row.revision,onChange:e=>setInputRow(index,'revision',e.target.value)}),
      h('input',{'aria-label':'第'+(index+1)+'行label',placeholder:'名称',style:{...control,flex:'1 1 140px'},value:row.label,onChange:e=>setInputRow(index,'label',e.target.value)}),
      button('移除第'+(index+1)+'行',()=>setForm(current=>({...current,inputs:current.inputs.filter((_,i)=>i!==index)}),busy,{style:{...control,padding:'4px 8px'}})))),
    h('div',{className:'nonlit-actions'},button('添加输入材料行',()=>setForm(current=>({...current,inputs:[...current.inputs,{type:'material',documentId:'',revision:'',label:''}]}),busy)),
      h('button',{type:'submit',style:primaryControl,disabled:busy},'保存评估'),button('取消评估草稿',()=>setForm(null),busy)))
}
export function AssessmentsPanel({ projectId, caseId, onAskAgent }) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [paste,setPaste]=useState(''),[docxText,setDocxText]=useState(''),[docxResult,setDocxResult]=useState(null),[csvPath,setCsvPath]=useState(''),[materials,setMaterials]=useState([])
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const list=async()=>setRows((await api('/assessments/list?project_id='+encodeURIComponent(projectId))).records)
    useEffect(()=>{run(list)},[projectId])
    useEffect(()=>{if(caseId)api('/evidence?caseId='+encodeURIComponent(caseId)).then(v=>setMaterials(v.evidence||[])).catch(()=>{})},[caseId])
    const save=()=>run(async()=>{
      const saved=await api('/assessments/save',{project_id:projectId,kind:form.kind,title:form.title,method_ref:METHOD_REFS[form.kind],input_refs:form.inputs.filter(r=>r.documentId.trim()).map(r=>({type:r.type,documentId:r.documentId.trim(),revision:r.revision===''?null:Number(r.revision),label:r.label}))})
      setSelected(saved);setForm(null);await list();setNotice('评估已登记；方法全文经侧会话执行后在此回填结构 JSON。')
    })
    const openItem=id=>run(async()=>{setSelected(null);setSelected(await api('/assessments/item?id='+encodeURIComponent(id)))})
    const applyStructure=(endpoint,payload,done)=>run(async()=>{const value=await api('/assessments/'+endpoint,{assessmentId:selected.id,expectedRevision:selected.revision,...payload});setSelected(value);setPaste('');setNotice(done||'结构化结果已回填')})
    const parsePaste=()=>{try{return JSON.parse(paste)}catch{throw Error('粘贴内容不是合法 JSON；把侧会话产出的结构 JSON 原样粘贴')}}
    const generateDocx=()=>run(async()=>{if(!docxText.trim())throw Error('请先粘贴制度修订稿全文');const value=await api('/assessments/artifact',{assessmentId:selected.id,text:docxText});setDocxResult(value.artifact);setSelected(value.assessment);setNotice(value.reused?'已有修订稿登记，未重复生成：'+value.artifact.path:'制度修订稿已生成：'+value.artifact.path)})
    const exportCsv=()=>run(async()=>{const value=await api('/assessments/index-csv',{assessmentId:selected.id});setCsvPath(value.path);setSelected(value.assessment);setNotice('实施索引已生成：'+value.path)})
    const methodLine=h('p',{className:'nonlit-muted'},'方法文件（只读引用）：'+(selected?selected.method_ref||'未登记':'按类别自动带出'))
    const detailCtx={paste,setPaste,busy,applyStructure,parsePaste,docxText,setDocxText,docxResult,csvPath,generateDocx,exportCsv}
    const detail=()=>{const result=selected.result||{},coverage=selected.coverage||{};if(selected.kind==='use_case_triage')return renderTriageDetail(result,detailCtx);if(selected.kind==='policy_monitor')return renderMonitorDetail(result,coverage,detailCtx);if(selected.kind==='policy_diff')return renderDiffDetail(result,detailCtx);if(selected.kind==='legal_syllogism')return renderSyllogismDetail(selected,result,detailCtx);if(selected.kind==='regulation_implementation')return renderRegulationDetail(result,detailCtx);return h('p',{className:'nonlit-muted'},'该类别暂无专属详情渲染。')}
    return h('section',{'data-assessments':true,style:{borderTop:'1px solid var(--ds-border)',paddingTop:20,marginTop:28}},
      h('div',{className:'nonlit-actions',style:{justifyContent:'space-between'}},h('h2',null,'合规与制度'),button('新建评估',()=>{setForm({kind:'use_case_triage',title:'',inputs:[]});setSelected(null);setDocxResult(null);setCsvPath('')},busy)),
      h('p',{className:'nonlit-muted'},'用例分诊/政策漂移/规则-政策 diff/法律三段论/制度实施五类结构化登记；方法全文在侧会话执行，此处回填结构 JSON；建议只生成提案，不自动实施。'),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      form?renderAssessmentForm({form,setForm,materials,methodLine,busy,save})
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
export function ApprovalChainPanel({ projectId, caseId, onAskAgent }) {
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
export function SyllogismPanel({ caseId, evidence, onAskAgent }) {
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
export function ConflictFindings({check}) {
    const [facts,setFacts]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const roleNames={CLIENT:'委托方',OPPOSING_PARTY:'对方',THIRD_PARTY:'第三人',CO_LITIGANT:'共同诉讼人',AGENT:'代理人',WITNESS:'证人',OTHER:'其他当事人'},hits=check.hitDetail?.hits||[],groups={direct:'直接风险线索',historical:'历史关联',unknown:'身份或关系待核'},severity={LOW:'一般提示',MEDIUM:'需核实',HIGH:'高风险',BLOCKING:'重点规避'}
    const basis={registered_client_id:'已登记同一主体ID',identifier_text:'登记识别码文字一致',different_identifier_text:'登记识别码文字不同',different_document_types:'证件类型不同，需复核',name_only:'仅名称匹配，身份未核'}
    const inspect=async hit=>{setBusy(true);setError('');setFacts(null);try{if(hit.caseId){const value=await api('/workbench/case?id='+encodeURIComponent(hit.caseId));setFacts({kind:'案件',title:value.case.title,identity:value.case.id,description:[value.case.caseNo,value.case.party,value.case.case_status].filter(Boolean).join(' · '),parties:value.parties.map(row=>row.name+'（'+row.role+'）').join('；')})}else{const value=await api('/clients/profile?id='+encodeURIComponent(hit.clientId));setFacts({kind:'档案',title:value.client.name,identity:value.client.id,description:[value.client.profile.idType,value.client.profile.idNumber,value.client.profile.creditCode,value.client.profile.phone].filter(Boolean).join(' · ')})}}catch(e){setError(e.message)}finally{setBusy(false)}}
    return h('div',{'data-conflict-findings':true,style:{margin:'16px 0'}},h('p',{className:'client-muted'},'以下为本次检索时的登记快照，来源资料按当前库只读核对。姓名或识别码匹配不代替身份核验及利益冲突的专业判断。'),error&&h('p',{role:'alert',style:{color:color.danger}},error),
      hits.length?Object.entries(groups).map(([key,label])=>{const rows=hits.filter(hit=>(hit.classification||'unknown')===key);return rows.length?h('section',{key,'aria-label':label,style:{marginTop:18}},h('h3',null,`${label}（${rows.length}）`),rows.map((hit,index)=>hit.restricted?h('p',{key:index},'受限命中 · '+hit.ourParty+' · '+hit.matchedField):h('article',{key:(hit.sourceId||hit.name)+index,'data-conflict-source-id':hit.sourceId||'',style:{padding:'12px 0',borderTop:'1px solid var(--ds-border)'}},h('strong',null,hit.name),h('span',null,' · '+(severity[hit.severity]||hit.severity)+' · '+(hit.source==='client_roster'?'名册关系未核':roleNames[hit.storedRole]||hit.storedRole||'身份未登记')),h('p',null,hit.reason),h('p',{className:'client-muted'},basis[hit.identity?.basis]||'仅名称匹配，身份未核'),h('p',{className:'client-muted'},hit.caseTitle?hit.caseTitle+' · '+hit.caseId:hit.clientId?'主体ID：'+hit.clientId:hit.caseId?'来源案件：'+hit.caseId:'来源为名册名称，未关联稳定主体ID'),(hit.caseId||hit.clientId)&&button('查看来源资料',()=>inspect(hit),busy,{'aria-label':'查看来源资料 '+(hit.sourceId||index)})))):null}):h('p',{'aria-label':'冲突检索未命中'},'未命中已登记的冲突线索；不等同于法律上不存在冲突。'),
      facts&&h('aside',{'aria-label':'冲突来源资料',style:{padding:14,border:'1px solid var(--ds-border)',marginTop:12}},h('div',{className:'client-actions'},h('strong',null,facts.kind+'：'+facts.title),button('关闭来源资料',()=>setFacts(null))),h('p',{className:'client-muted'},facts.identity),h('p',null,facts.description),facts.parties&&h('p',null,facts.parties)))
  }
export function ConflictApplication({initialClientId,initialCheckId,onBack,roles}) {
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
