/* Extracted panel module: panel-group-14.js */
import { registerFile, useRegister } from './panel-group-13.js'
import { React, api, button, centsTextOf, color, control, entryBox, h, leadCell, pickOne, primaryControl, useEffect, useState } from './shared-ui.js'

export function EntityComplianceTab({caseId}) {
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
export function CaseFactCandidates({ caseId }) {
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
export function CaseBlockersBanner({caseId}) {
    const [data,setData]=useState(null),[action,setAction]=useState('issue_identification')
    const refresh=async a=>{try{setData(await api('/case-analysis/blockers?caseId='+encodeURIComponent(caseId)+'&action='+encodeURIComponent(a||action)))}catch{setData({blockers:[]})}}
    useEffect(()=>{refresh()},[caseId])
    const blockers=data?.blockers||[]
    return h('section',{'data-next-step-blockers':true,'aria-label':'下一步提示',style:{padding:10,border:'1px solid var(--ds-border)',marginBottom:12}},
      h('div',null,h('strong',null,'下一步提示（仅提示，不阻断其他页签）'),' ',h('select',{'aria-label':'选择动作',value:action,onChange:e=>{setAction(e.target.value);refresh(e.target.value)}},[['issue_identification','争点提取'],['legal_research','法律研究'],['legal_analysis','法律分析'],['deliver','交付'],['write_local_doc','新建 DOCX']].map(([k,l])=>h('option',{key:k,value:k},l)))),
      blockers.length?h('ul',null,blockers.map(b=>h('li',{key:b.code,'data-blocker-code':b.code},b.message+' → '+b.nextAction))):h('p',{className:'muted'},'所选动作无阻断；写作与查材料可独立使用。'))
  }
const renderExtractionDiffTable=({profile,busy,patch,locate,setForm,applyField})=>h('table',{'aria-label':'画像差量并排',style:{width:'100%',borderCollapse:'collapse',marginTop:10}},
  h('thead',null,h('tr',null,['字段','AI 原值','人工值','出处','操作'].map(label=>h('th',{key:label,style:leadCell},label)))),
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
  profile.diff.gaps.length?h('tfoot',null,h('tr',null,h('td',{colSpan:5,style:{...leadCell,color:color.danger}},'未核缺口：'+profile.diff.gaps.join('；')))):null)
/* P07-W02 / A1169：稳定实体 ID 双层覆盖投影（AI 原值只读/人工值/出处/缺口并排；
 * 子表行隐藏·恢复·排序、字段清空 null、删覆盖恢复 AI 值；跨重启有效；同一
 * effectiveProfile 供展示/导出/提醒。 */
const renderEffectiveProfile=({ep,busy,editField,patchUser})=>h('section',{'data-effective-profile':true,style:{marginTop:14}},
  h('h4',null,'有效画像投影（AI 原值 / 人工值 / 出处 / 缺口）'),
  Object.values(ep.scalars||{}).map(s=>h('div',{key:s.key,'data-scalar':s.key},
    h('strong',null,s.key),' · AI：'+s.aiValues.map(v=>v.value).join(' / '),
    ' · 人工/有效：'+(s.origin==='lawyer'?s.value:s.origin==='cleared'?'（清空）':s.value),
    ' · 出处：'+(s.source?.quote||s.source?.materialId||'—'),s.conflict?' · 冲突并列':'',
    button('改人工值',()=>editField(s.key,s.value),busy),
    button('还原 AI 值',()=>patchUser({remove_fields:[s.key]}),busy),
    button('清空',()=>patchUser({fields:{[s.key]:null}}),busy))),
  Object.entries(ep.rows||{}).map(([table,rows])=>h('div',{key:table,'data-subtable':table},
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
  ep.orphans?.length>0&&h('p',{className:'muted'},'孤儿差量（保留待人核）：'+ep.orphans.join('、')),
  ep.notice&&h('pre',{className:'muted',style:{whiteSpace:'pre-wrap'}},ep.notice))
export function ExtractionProfileTab({ caseId, caseRevision, onChanged }) {
    const [status,setStatus]=useState(null),[profile,setProfile]=useState(null),[form,setForm]=useState(null)
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[model,setModel]=useState(''),[source,showSource]=useState(null),[extracting,setExtracting]=useState(false)
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const refresh=async()=>{showSource(null);setStatus(await api('/extraction/status?caseId='+encodeURIComponent(caseId)));const value=await api('/extraction/profile?caseId='+encodeURIComponent(caseId));setProfile(value.present?value:null)}
    useEffect(()=>{run(refresh)},[caseId])
    const startExtraction=()=>run(async()=>{
      if(profile&&!window.confirm('重抽不覆盖手工值：将按稳定实体 ID 保留人工差量并重新投影。确认继续？'))return
      setExtracting(true)
      try { const value=await api('/extraction/start',{caseId,model,confirm:true}); setNotice(value.status==='stale'?'材料或主档已变化，仅保留过期草稿。':'已生成待核候选。') }
      finally {setExtracting(false);await refresh()}
    })
    const stop=async()=>{const current=await api('/extraction/status?caseId='+encodeURIComponent(caseId));if(current.lastRequest?.status==='running')await api('/extraction/stop',{caseId,requestId:current.lastRequest.id})}
    const patch=(path,delta)=>run(async()=>{await api('/extraction/overrides',{caseId,overrides:{[path]:delta},expectedRevision:profile.effectiveRevision});await refresh()})
    const patchUser=patchValue=>run(async()=>{await api('/extraction/overrides',{caseId,expectedRevision:profile.effectiveRevision,overrides:patchValue});await refresh()})
    const editField=(path,current)=>{const value=window.prompt('人工值（留空表示清空为 null；要恢复 AI 值请用还原按钮）',current??'');if(value===null)return;patchUser({fields:{[path]:value===''?null:value}})}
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
      profile&&renderExtractionDiffTable({profile,busy,patch,locate,setForm,applyField}),
      profile?.effectiveProfile&&renderEffectiveProfile({ep:profile.effectiveProfile,busy,editField,patchUser}),
      profile&&form&&h('form',{'aria-label':'人工差量',onSubmit:e=>{e.preventDefault();saveOverride()},style:{padding:14,border:'1px solid var(--ds-border)',marginTop:10,display:'grid',gap:10}},
        h('strong',null,'人工差量：'+form.path),h('label',null,'律师值 ',h('input',{required:true,value:form.value,onChange:e=>setForm({...form,value:e.target.value}),style:control})),h('label',null,'备注（可选） ',h('input',{value:form.note,onChange:e=>setForm({...form,note:e.target.value}),style:control})),h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'按版本保存差量'),button('取消',()=>setForm(null),busy))))
  }
const { buildOwnWordsAppendix } = require('../own-words-shared.js')
export function OwnWordsPanel({ caseId, caseTitle, court }) {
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
export function DocketWatchPanel({ caseId }) {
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
export function RenewalWindowPanel({ projectId, caseId }) {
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
