/* Extracted panel module: panel-group-10.js */
import { ContractReviewApplication } from './contract-review-app.js'
import { ApprovalChainPanel, AssessmentsPanel } from './panel-group-11.js'
import { CompliancePanel, DataRequestPanel, DisclosureSchedulePanel, ExpansionPanel, InvestigationPanel, PostClosingPanel } from './panel-group-13.js'
import { RenewalWindowPanel } from './panel-group-14.js'
import { DiligencePanel, LeaveRegisterPanel } from './panel-group-15.js'
import { PlaybookLibraryPanel } from './playbook-library.js'
import { React, api, button, color, control, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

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
export function StaleMarkChip({ mark, onRefresh, busy }) {
    if (!mark || mark.stale === false) return null
    return h('span',{className:'jd-actions','data-stale-chip':mark.stale===true?'stale':'unchecked',style:{display:'inline-flex',gap:6,alignItems:'center'}},
      mark.stale===true
        ?h('span',{style:{background:'#fff3b0',color:'#6b5300',padding:'1px 6px',borderRadius:4}},'原输入已变化'+(mark.reason?' · '+mark.reason:''))
        :h('span',{style:{background:'#eef0f3',color:'#6b7280',padding:'1px 6px',borderRadius:4}},'未核'+(mark.reason?' · '+mark.reason:'')),
      mark.stale===true&&button('刷新此产物',()=>onRefresh&&onRefresh(),busy,{'data-refresh-run':true}))
  }
function WorkpackTable({ active, busy, onSaveRows }) {
    return h('div', { style: { marginTop: 8, overflowX: 'auto' } },
      h('div', { className: 'nonlit-actions' }, button('新增一行', () => onSaveRows(active, [...(active.rows || []), { status: 'draft' }]), busy)),
      h('table', { 'aria-label': active.title, style: { width: '100%', borderCollapse: 'collapse', marginTop: 6 } },
        h('thead', null, h('tr', null, [...(active.columns || []).map((c) => h('th', { key: c.key, style: leadCell }, c.label)), h('th', { key: '_op', style: leadCell }, '操作')])),
        h('tbody', null, (active.rows || []).map((row, idx) => h('tr', { key: row.id || idx, 'data-row-status': row.status || '' },
          (active.columns || []).map((c) => h('td', { key: c.key, style: leadCell },
            String(row[c.key] ?? ''),
            row.sources && c.key === 'courier_id' && row.sources.courier && !row.sources.courier.available && h('span', { style: { color: color.danger, marginLeft: 4 } }, '来源已移除'))),
          h('td', { style: leadCell },
            row.status === 'candidate' && h('span', { 'data-candidate-badge': 'true', style: { marginRight: 6, padding: '1px 4px', border: '1px solid #b8860b' } }, 'candidate'),
            row.status === 'candidate' && button('采纳', () => { const next = [...active.rows]; next[idx] = { ...row, status: 'confirmed' }; onSaveRows(active, next) }, busy),
            row.status === 'candidate' && button('驳回', () => onSaveRows(active, active.rows.filter((_, i) => i !== idx)), busy),
            button('删除行', () => onSaveRows(active, active.rows.filter((_, i) => i !== idx)), busy)))))))
  }
export function WorkpackPanel({ ownerType = 'project', ownerId = '', onNavigateApplication } = {}) {
    const [kinds, setKinds] = useState([]), [workpacks, setWorkpacks] = useState([]), [activeId, setActiveId] = useState('')
    const [newKind, setNewKind] = useState('scope_confirmation'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      if (!ownerId) return
      const [kRes, wRes] = await Promise.all([api('/nonlit/workpacks/kinds'), api(`/nonlit/workpacks?owner_type=${encodeURIComponent(ownerType)}&owner_id=${encodeURIComponent(ownerId)}`)])
      setKinds(kRes.kinds || [])
      const list = wRes.workpacks || []
      setWorkpacks(list)
      if (list.length && !activeId) setActiveId(list[0].id)
    }
    useEffect(() => { run(load) }, [ownerType, ownerId])
    const active = workpacks.find((w) => w.id === activeId) || null
    const createWp = () => run(async () => {
      const res = await api('/nonlit/workpacks/create', { owner_type: ownerType, owner_id: ownerId, kind: newKind })
      await load(); setActiveId(res.workpack.id); setNotice(`已建立工作包：${res.workpack.title}`)
    })
    const saveRows = (wp, nextRows) => run(async () => {
      const res = await api('/nonlit/workpacks/rows', { id: wp.id, rows: nextRows, expectedRevision: wp.revision })
      setWorkpacks((prev) => prev.map((it) => (it.id === wp.id ? res.workpack : it))); setNotice('工作包行已保存')
    })
    const suggest = (wp) => run(async () => {
      const res = await api('/nonlit/workpacks/suggest', { id: wp.id, prompt: '' })
      setWorkpacks((prev) => prev.map((it) => (it.id === wp.id ? res.workpack : it))); setNotice('已生成 AI 候选行（需人工采纳才转正式行）')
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
      active && h(WorkpackTable, { active, busy, onSaveRows: saveRows }))
  }
const NONLIT_KINDS={advisory:'常年顾问',nonlit:'非诉项目'},NONLIT_STATES={active:'办理中',closed:'已结束',archived:'已归档'},SERVICE_STATES={open:'待办理',done:'已完成',cancelled:'已取消'}
const NONLIT_CSS='.nonlit-form{max-width:980px;display:grid;gap:16px}.nonlit-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.nonlit-form label{display:grid;gap:6px}.nonlit-form input,.nonlit-form select,.nonlit-form textarea{font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px;box-sizing:border-box;width:100%}.nonlit-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.nonlit-muted{color:var(--ds-text-muted)}'
function NonlitProjectForm({form,setForm,clients,cases,busy,onAskAgent,onSave,onCancel}) {
    const input=(label,key,type='text')=>h('label',null,label,h('input',{'aria-label':label,type,value:form[key],onChange:e=>setForm({...form,[key]:e.target.value})}))
    const select=(label,key,values)=>h('label',null,label,h('select',{'aria-label':label,value:form[key],onChange:e=>setForm({...form,[key]:e.target.value})},values.map(([value,label])=>h('option',{key:value,value},label))))
    return h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();onSave()}},h('h2',null,form.id?'编辑非诉项目':'新建非诉项目'),
      h('div',{className:'nonlit-fields'},input('项目名称','title'),input('服务对象','party_name'),select('项目类别','kind',Object.entries(NONLIT_KINDS)),select('项目状态','status',Object.entries(NONLIT_STATES)),input('项目承办人','owner'),select('项目关联当事人','client_id',[['','未关联档案'],...clients.map(row=>[row.id,row.name])]),select('项目关联案件','case_id',[['','未关联案件'],...cases.map(row=>[row.id,row.title])]),input('服务开始日','started_on','date'),input('服务结束日','ended_on','date')),
      h('label',null,'服务范围',h('textarea',{'aria-label':'服务范围',rows:4,value:form.scope,onChange:e=>setForm({...form,scope:e.target.value})})),
      h('label',null,'项目备注',h('textarea',{'aria-label':'项目备注',rows:3,value:form.notes,onChange:e=>setForm({...form,notes:e.target.value})})),
      h('p',{className:'nonlit-muted'},'日期未登记可留空，服务记录保留在本项目。费用通过营收台账登记。'),
      /* P04-W07（A0301）：用工分类入口——未开工/已开工切换+逐因素输入，经现壳侧会话执行 worker-classification 方法（前瞻建议与既往责任分输出；无源测试标 UNKNOWN）。 */
      h(WorkerClassificationPanel,{key:'worker-classification',onAskAgent}),
      h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存非诉项目'),button('取消项目编辑',onCancel,busy)))
  }
function NonlitProjectDetail({selected,activeSection,setActiveSection,service,setService,busy,launchDraft,setLaunchDraft,openedReview,setOpenedReview,onBack,onEdit,onOpenCase,onSaveService,onCancelService,onNavigateApplication,onAskAgent}) {
    const p=selected.project
    return h('div',null,
      h('div',{className:'nonlit-actions'},button('返回项目列表',onBack,busy),button('编辑非诉项目',()=>onEdit(p),busy),p.case_id&&button('打开项目关联案件',()=>onOpenCase(p.case_id),busy)),
      h('h2',null,p.title),h('p',null,`${p.party_name} · ${NONLIT_KINDS[p.kind]} · ${NONLIT_STATES[p.status]}`),
      h('p',{className:'nonlit-muted'},`服务期间 ${p.started_on||'未登记'} 至 ${p.ended_on||'未登记'} · ${p.owner||'承办人未登记'}`),
      h('p',{style:{whiteSpace:'pre-wrap'}},p.scope),h('p',{style:{whiteSpace:'pre-wrap'}},p.notes),
      h(NonlitCounts,{projectId:p.id,key:'counts-'+p.id}),
      Array.isArray(selected.nav?.sections)&&h('nav',{'aria-label':'项目详情分流','data-nonlit-nav':true,style:{display:'flex',gap:8,flexWrap:'wrap',margin:'8px 0'}},
        selected.nav.sections.map(sec=>button(sec.label,()=>setActiveSection(sec.key),false,{'data-nav-section':sec.key,style:activeSection===sec.key?primaryControl:{}}))),
      h(WorkpackPanel,{ownerType:'project',ownerId:p.id,key:'wp-'+p.id,onNavigateApplication}),
      !p.case_id&&h('section',{'data-pure-nonlit-links':true,style:{margin:'8px 0',padding:8,border:'1px solid var(--ds-border)',borderRadius:6}},
        h('strong',null,'纯非诉项目关联（案号可空，解除不删文书）'),
        h('div',null,`已关联文书 ${(selected.links?.documents||[]).length} 份 · 已关联讨论 ${(selected.links?.threads||[]).length} 条`)),
      h(ProjectThreadsPanel,{projectId:p.id,key:'threads-'+p.id}),
      p.case_id&&h(DiligencePanel,{project:p,key:p.id}),
      p.case_id&&h(ProjectHandoff,{key:'handoff-'+p.id+p.case_id,project:p,services:selected.services}),
      h('div',{className:'nonlit-actions',style:{marginTop:24}},h('h2',null,'服务记录'),button('登记服务',()=>setService({title:'',body:'',service_on:'',minutes:'',status:'open'}),busy)),
      service?h('form',{className:'nonlit-form',onSubmit:e=>{e.preventDefault();onSaveService()}},h('div',{className:'nonlit-fields'},h('label',null,'服务事项',h('input',{'aria-label':'服务事项',required:true,value:service.title,onChange:e=>setService({...service,title:e.target.value})})),h('label',null,'实际服务日',h('input',{'aria-label':'实际服务日',type:'date',value:service.service_on,onChange:e=>setService({...service,service_on:e.target.value})})),h('label',null,'服务时长（分钟）',h('input',{'aria-label':'服务时长（分钟）',type:'number',min:0,step:1,value:service.minutes??'',onChange:e=>setService({...service,minutes:e.target.value})})),h('label',null,'服务状态',h('select',{'aria-label':'服务状态',value:service.status,onChange:e=>setService({...service,status:e.target.value})},Object.entries(SERVICE_STATES).map(([value,label])=>h('option',{key:value,value},label))))),h('label',null,'服务内容',h('textarea',{'aria-label':'服务内容',required:true,rows:5,value:service.body,onChange:e=>setService({...service,body:e.target.value})})),h('div',{className:'nonlit-actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存服务记录'),button('取消服务编辑',onCancelService,busy))):
      selected.services.length?h('div',{style:{overflowX:'auto'}},h('table',{'aria-label':'项目服务记录',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['事项与记录','日期 / 时长','状态','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,selected.services.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},h('strong',null,row.title),h('p',{style:{whiteSpace:'pre-wrap'}},row.body)),h('td',{style:leadCell},row.service_on||'日期未登记',h('p',null,row.minutes===null?'时长未登记':row.minutes+'分钟')),h('td',{style:leadCell},SERVICE_STATES[row.status]),h('td',{style:leadCell},button('编辑服务：'+row.title,()=>setService({...row}),busy))))))):h('p',{className:'nonlit-muted'},'还没有服务记录，点击“登记服务”保留办理过程。'),
      h(CompliancePanel,{projectId:p.id,caseId:p.case_id,key:'compliance-'+p.id}),h(PostClosingPanel,{projectId:p.id,caseId:p.case_id,key:'postclosing-'+p.id}),h(DisclosureSchedulePanel,{projectId:p.id,caseId:p.case_id,key:'disclosure-'+p.id}),h(InvestigationPanel,{projectId:p.id,caseId:p.case_id,key:'investigation-'+p.id}),h(ExpansionPanel,{projectId:p.id,key:'expansion-'+p.id}),h(DataRequestPanel,{projectId:p.id,caseId:p.case_id,key:'datarequest-'+p.id}),h(RenewalWindowPanel,{projectId:p.id,caseId:p.case_id,key:'renewal-'+p.id}),h(LeaveRegisterPanel,{projectId:p.id,key:'leave-'+p.id}),h(ContractIntakePanel,{projectId:p.id,caseId:p.case_id,key:'intake-'+p.id,onLaunchReview:draft=>setLaunchDraft(draft)}),h(ContractReviewApplication,{projectId:p.id,key:p.id,initialDraft:launchDraft,onDraftConsumed:()=>setLaunchDraft(null),openedReview,onReviewConsumed:()=>setOpenedReview(null),onNavigateApplication}),
      /* P04-W07（A0335/A0338/A0341/N009）：合规与制度评估面板（五类 kind 结构化登记）+ A0365 公司审批链入口（服务记录区；报告回填为 deliverable）。 */
      h(AssessmentsPanel,{projectId:p.id,caseId:p.case_id,key:'assessments-'+p.id,onAskAgent}),
      h(ApprovalChainPanel,{projectId:p.id,caseId:p.case_id,key:'approval-chain-'+p.id,onAskAgent}))
  }
export function NonlitApplication({navigationTarget,onNavigateApplication,onAskAgent,pendingIntent,ackApplicationIntent,runApplicationIntent}={}) {
    const [rows,setRows]=useState([]),[selected,setSelected]=useState(null),[form,setForm]=useState(null),[service,setService]=useState(null)
    const [cases,setCases]=useState([]),[clients,setClients]=useState([]),[query,setQuery]=useState(''),[kind,setKind]=useState(''),[status,setStatus]=useState(''),[caseId,setCaseId]=useState(navigationTarget?.caseId||'')
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    // P04-W03（A0021）：合同请求分诊「按分诊结果建审查」跳转——tier=full 的请求带默认字段打开创建审查表单（launchDraft 经 prop 传给 ContractReviewApplication，用后即清）。
    const [launchDraft,setLaunchDraft]=useState(null),[openedReview,setOpenedReview]=useState(null)
    // P04-W04（A0104）：NonlitApplication 内新 tab——「立场规则库」子区（库列表/rung 编辑/提取/fit 报告/偏差与提案闭环面板）。
    const [pbView,setPbView]=useState(false),[activeSection,setActiveSection]=useState('workpacks')
    const run=async(fn)=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>setRows((await api('/nonlit')).records)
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
            await open(projectId); setPbView(false); setOpenedReview(value)
          } finally { ackApplicationIntent?.(id) }
        })
      })
    }, [pendingIntent])
    const blank=()=>({title:'',party_name:'',client_id:'',case_id:caseId==='__none__'?'':caseId,kind:'nonlit',status:'active',owner:'',scope:'',notes:'',started_on:'',ended_on:''})
    const edit=record=>{setError('');setNotice('');setForm({...record});setService(null)}
    const save=()=>run(async()=>{const value=await api('/nonlit/save',{...form,...(form.id?{expectedRevision:form.revision}:{})});setSelected(value);setForm(null);await refresh();setNotice('非诉项目已保存')})
    const saveService=()=>run(async()=>{const value=await api('/nonlit/services/save',{...service,project_id:selected.project.id,minutes:service.minutes===''?null:Number(service.minutes),...(service.id?{expectedRevision:service.revision}:{})});setSelected(value);setService(null);setNotice('服务记录已保存')})
    const visible=rows.filter(row=>(!kind||row.kind===kind)&&(!status||row.status===status)&&(!caseId||row.case_id===(caseId==='__none__'?'':caseId))&&(!query||[row.title,row.party_name,row.owner,row.scope].some(v=>v.toLowerCase().includes(query.toLowerCase()))))
    return h('section',{'data-nonlit-workbench':true,style:{padding:24,height:'100%',overflow:'auto',color:color.text,background:color.background,fontSize:13}},
      h('style',null,NONLIT_CSS),
      h('header',{className:'nonlit-actions',style:{justifyContent:'space-between',marginBottom:20}},h('div',null,h('h1',{style:{margin:0,fontSize:22}},'非诉与顾问'),h('p',{className:'nonlit-muted'},'项目、服务记录与合同审查')),h('div',{className:'nonlit-actions'},button(pbView?'返回项目列表':'立场规则库',()=>{setPbView(v=>!v);setError('');setNotice('')},busy,{'data-playbooks-tab':true,style:pbView?primaryControl:{}}),button('新建非诉项目',()=>{setPbView(false);edit(blank())},busy,{style:pbView?{}:primaryControl}))),
      error&&h('p',{role:'alert',style:{color:color.danger}},error),notice&&h('p',{role:'status'},notice),
      /* P04-W04（A0104/A0150/A0151/A0152/A0096/A0097）：立场规则库子区（tab 内容）。 */
      pbView?h(PlaybookLibraryPanel):
      form?h(NonlitProjectForm,{form,setForm,clients,cases,busy,onAskAgent,onSave:save,onCancel:()=>{setForm(null);setNotice('已取消，本次编辑未保存')}}):
      selected?h(NonlitProjectDetail,{selected,activeSection,setActiveSection,service,setService,busy,launchDraft,setLaunchDraft,openedReview,setOpenedReview,onBack:()=>{setSelected(null);setService(null)},onEdit:edit,onOpenCase:id=>{if(!onNavigateApplication?.('juscite-cases-workbench',{caseId:id}))setError('关联案件入口暂不可用')},onSaveService:saveService,onCancelService:()=>{setService(null);setNotice('服务编辑已取消')},onNavigateApplication,onAskAgent}):
      h('div',null,h('div',{className:'nonlit-actions'},h('input',{'aria-label':'搜索非诉项目',placeholder:'名称、对象、承办人、服务范围',value:query,onChange:e=>setQuery(e.target.value),style:{...control,flex:'1 1 240px'}}),h('select',{'aria-label':'筛选项目类别',value:kind,onChange:e=>setKind(e.target.value),style:control},h('option',{value:''},'全部类别'),Object.entries(NONLIT_KINDS).map(([value,label])=>h('option',{key:value,value},label))),h('select',{'aria-label':'筛选项目状态',value:status,onChange:e=>setStatus(e.target.value),style:control},h('option',{value:''},'全部状态'),Object.entries(NONLIT_STATES).map(([value,label])=>h('option',{key:value,value},label))),h('select',{'aria-label':'非诉案件范围',value:caseId,onChange:e=>setCaseId(e.target.value),style:control},h('option',{value:''},'全部案件及未关联'),h('option',{value:'__none__'},'未关联案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title)))),
        visible.length?h('table',{'aria-label':'非诉项目表',style:{width:'100%',borderCollapse:'collapse',marginTop:16}},h('thead',null,h('tr',null,['项目 / 对象','类别 / 状态','承办人 / 期间'].map(label=>h('th',{key:label,style:leadCell},label)))),h('tbody',null,visible.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('p',null,row.party_name)),h('td',{style:leadCell},NONLIT_KINDS[row.kind],h('p',{className:'nonlit-muted'},NONLIT_STATES[row.status])),h('td',{style:leadCell},row.owner||'未登记',h('p',{className:'nonlit-muted'},(row.started_on||'未登记')+' 至 '+(row.ended_on||'未登记'))))))):h('p',{className:'nonlit-muted',style:{marginTop:24}},'当前范围还没有非诉项目，可点击“新建非诉项目”登记。')))
  }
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
export const ASSESS_KIND_NAMES = { use_case_triage: '用例分诊', policy_monitor: '政策漂移', policy_diff: '规则-政策 diff', legal_syllogism: '法律三段论', regulation_implementation: '制度实施' }
export const ASSESS_STATUS_NAMES = { open: '登记在案', pending_implementation: '已拟公告待实施', implemented: '已实施（发布证据齐备）' }
export const FOUR_STATE_NAMES = { PROCEED: '可进行', PIA_REQUIRED: '需 PIA', DPIA_MANDATORY: '强制 DPIA', STOP: '停止', NEEDS_INFO: '缺源待核（needs_info）' }
export const FACE_NAMES = { policy: '政策 policy', cmp: 'CMP', store_label: '商店标签', consent: '同意流', sector_notice: '行业通知' }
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
