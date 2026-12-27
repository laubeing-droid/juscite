/* Extracted panel module: panel-group-04.js */
import { YuandianInvestigationPanel } from './panel-group-22.js'
import { React, api, button, control, downloadContractFile, h, useEffect, useRef, useState } from './shared-ui.js'

export function AccessPanel({caseId,refresh}) {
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
export function WallsPanel({caseId,refresh}) {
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
export function JurisdictionSelectRegion({caseId,onAskAgent}) {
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
export function CasePlaybook({caseId}) {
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
export function CaseThreads({caseId,activeThreadId,onSelectThread}){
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
function InvestigationProgress({task,reasons,raw,model,enable,busy,onRaw,onCorrect,onContinue,onRun,onCancel}){
    const btn=(label,handler,disabled=busy)=>h('button',{type:'button',onClick:handler,disabled},label)
    const statusText=({paused:'暂停',ready:'已整理',completed:task.complete?'全报告待核':'阶段报告待核',failed:'失败',running:'生成中',cancelled:'已取消',unknown:'需核查原会话'})[task.status]
    return h('section',{'aria-label':'调查进度'},
      h('h4',null,task.party+' · '+task.stance+' · '+statusText),
      h('p',null,task.rows.length+' 份已整理，'+task.remaining.length+' 份未处理'),
      reasons.length>0&&h('p',{role:'alert'},'引用已变化，请重建调查。'+reasons.join('；')),
      task.rows.map(r=>h('div',{key:r.docId},r.stage+' '+r.endpoint+' '+r.page+'/'+r.totalPages+' · '+(r.failed?'失败':'成功')+' · '+r.label+(r.confirmed?'（已确认）':''),
        btn('原响应',()=>onRaw(r.docId)),
        btn('更正建议名',()=>{const label=prompt('只修改结果列，原件不变',r.label);if(label)onCorrect(r.docId,label)}))),
      raw&&h('pre',{style:{whiteSpace:'pre-wrap'}},raw),
      task.remaining.length>0&&btn('继续整理',onContinue),
      h('label',null,h('input',{type:'checkbox',checked:model,onChange:e=>enable(e.target.checked)}),'调用当前模型（需确认发送范围）'),
      task.activities?.map((event,i)=>h('p',{key:i},[event.kind,event.toolName,event.status].filter(Boolean).join(' · '))),
      task.outputType!=='skill'&&btn('整理报告',onRun,busy||!!reasons.length||!!task.remaining.length||['running','unknown'].includes(task.status)),
      (busy||['running','paused','unknown'].includes(task.status))&&btn('停止调查',onCancel,false))
  }
export function ExecutionInvestigationPanel({caseId}){
    const [task,set]=useState(null),[reasons,warn]=useState([]),[docs,list]=useState([]),[ids,select]=useState([])
    const [party,subject]=useState(''),[stance,role]=useState('申请执行人'),[notice,tell]=useState('')
    const [busy,lock]=useState(false),[raw,preview]=useState(''),[model,enable]=useState(false),[history,remember]=useState([])
    const generation=useRef(0)
    const status=async(id,docId)=>api('/execution-investigation/status?'+new URLSearchParams({caseId,...(id?{taskId:id}:{}),...(docId?{docId}:{})}))
    async function refresh(id){
      const t=++generation.current,info=await status(id)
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
        const result=await api(action==='regenerate'?'/analysis/regenerate':'/execution-investigation/'+action,{caseId,taskId:task?.taskId,base_revision:task?.revision,...params})
        await refresh(result.task.taskId)
      }catch(e){tell(e.message);await refresh(task?.taskId).catch(failure=>tell(failure.message))}
      finally{lock(false)}
    }
    function run(previous){
      if(!confirm(model?'确认将已选响应中的事实原文交给当前模型研判？':'确认本次引用范围并整理为本地草稿？'))return
      act(previous?'regenerate':'report',{confirmed:true,useModel:model,outboundApproved:model,...(previous?{id:previous.id,outputRevision:previous.revision}:{})})
    }
    return h('details',null,h('summary',null,'执行调查与研判'),
      h('p',null,'选择本案已保存的原始响应。缺少任一阶段时只生成阶段报告。'),
      h('label',null,'被执行人 ',h('input',{value:party,onChange:e=>subject(e.target.value)})),
      h('label',null,' 执行立场 ',h('select',{value:stance,onChange:e=>role(e.target.value)},['申请执行人','被执行人','案外人'].map(x=>h('option',{key:x},x)))),
      h('details',null,h('summary',null,'响应格式示例'),h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify({stage:'P1',party,stance,endpoint:'已核查的查询名称',from:'2026-01-01',to:'2026-01-31',page:1,totalPages:1,records:[{subject:party,text:'原响应记录'}]},null,2))),
      h('div',{style:{maxHeight:155,overflow:'auto'}},docs.map(d=>h('label',{key:d.id,style:{display:'block'}},
        h('input',{type:'checkbox',checked:ids.includes(d.id),onChange:e=>select(e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id))}),d.title+' · r'+d.revision))),
      h('button',{type:'button',onClick:()=>act('start',{taskId:undefined,party,stance,sources:ids}),disabled:busy||!party.trim()||!ids.length},'建立调查'),
      history.length>0&&h('label',null,'调查历史 ',h('select',{value:task?.taskId||'',disabled:busy,onChange:e=>refresh(e.target.value).catch(e=>tell(e.message))},
        history.map(r=>h('option',{value:r.id,key:r.id},new Date(r.updatedAt).toLocaleString()+' · '+r.id.slice(0,8))))),
      task&&h(InvestigationProgress,{task,reasons,raw,model,enable,busy,onRaw:docId=>status(task.taskId,docId).then(v=>preview(v.raw)).catch(e=>tell(e.message)),onCorrect:(docId,label)=>act('start',{correction:{docId,label}}),onContinue:()=>act('start'),onRun:()=>run(),onCancel:()=>act('cancel')}),
      notice&&h('p',{role:'alert'},notice),
      h(OutputLifecyclePanel,{task,caseId,onRun:run,busy,openTask:refresh}),
      h(YuandianInvestigationPanel,{caseId}))
  }
