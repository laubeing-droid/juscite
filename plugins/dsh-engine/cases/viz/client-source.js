import {RedrawSection} from './client/src/redraw.tsx'
import React from 'react'
import {NlvTimelineSection} from './client/src/timeline-workbench.tsx'
import {TimelineJob} from './client/src/timeline-job.tsx'
import { CaseGraphHost } from './client/src/casegraph-host.tsx'
import {SelfprintPanel} from './client/src/selfprint.tsx'
import {SceneLibrary} from './client/src/scene-library.tsx'
import { ChartDirectory } from './client/src/chart-directory.tsx'
import { mountFactBoard } from './client/upstream/fact-board-builder.js'
import { mountCourseware } from './client/upstream/courseware-builder.js'
  const h = React.createElement, { useEffect, useRef, useState } = React
  const types = { timeline: '时间线与期间图', relation_graph: '关系图', flowchart: '流程图' }
  const formats = { svg: '矢量图 SVG', html: '离线 HTML', drawio: '可编辑 draw.io', vsdx: '可编辑 Visio', mmd: 'Mermaid 源码', pptx: '可编辑 PowerPoint', trace: '来源索引' }
  async function api(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-viz/' + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || '本机图件操作未完成')
    return value
  }
  const emptyItem = id => ({ id, kind: 'event', date: '', start: '', end: '', endConvention: 'exclusive', title: '', note: '', lane: 'a', src_sids: ['s1'], factualState: 'unreviewed' })
  const nextId = (prefix, rows, key = 'id') => { let n = 1; while (rows.some(row => row[key] === prefix + n)) n++; return prefix + n }
  function VizPage(props) {
    const [entered,setEntered]=useState('')
    const caseId=props?.navigationTarget?.caseId||props?.caseId||entered
    const [closed,setClosed]=useState(null)
    // P09-W05（A0414）：在 jv-tabs nav 后加按钮「呈报简表」，置 state nlvTab='brief'，
    // 渲染 BriefSection（事实/争点选择→生成→导出→预览/下载）；默认仍为可视化图件页。
    // P13-W179：加第三个页签「课件画布」→ CoursewareSection（建 job → mountCourseware 挂原 V7 画布）。
    // P09-W51（A1158）：在 jv-tabs nav 后加按钮「对抗主图」，置 state nlvTab='confrontation'，
    // 渲染 ConfrontationSection（选底稿→viz-run/start pipeline.py→各阶段真实状态→产物下载/失败格式标红）。
    const [nlvTab,setNlvTab]=useState('main')
    const nav=h('nav',{className:'jv-tabs','aria-label':'可视化视图'},
      h('button',{type:'button','aria-pressed':nlvTab==='main',onClick:()=>setNlvTab('main')},'可视化图件'),
      h('button',{type:'button','aria-pressed':nlvTab==='brief',onClick:()=>setNlvTab('brief')},'呈报简表'),
      h('button',{type:'button','aria-pressed':nlvTab==='courseware',onClick:()=>setNlvTab('courseware')},'课件画布'),
      h('button',{type:'button','aria-pressed':nlvTab==='confrontation',onClick:()=>setNlvTab('confrontation')},'对抗主图'))
    if(caseId&&closed!==caseId&&nlvTab!=='brief'&&nlvTab!=='courseware'&&nlvTab!=='confrontation')return h(React.Fragment,null,nav,h(CaseGraphHost,{caseId,key:caseId,onClose:()=>setClosed(caseId)}))
    return h(React.Fragment,null,
      nav,
      nlvTab==='brief'?h(BriefSection,{key:'brief-'+props?.activeThreadId,threadId:props?.activeThreadId,caseId}):
      nlvTab==='courseware'?h(CoursewareSection,{key:'courseware-'+props?.activeThreadId,threadId:props?.activeThreadId,caseId}):
      nlvTab==='confrontation'?h(ConfrontationSection,{key:'confrontation-'+props?.activeThreadId,threadId:props?.activeThreadId,caseId}):
      h(React.Fragment,null,
      props?.navigationTarget?.caseId||props?.caseId?h('button',{onClick:()=>setClosed(null)},'返回本案可视化板'):
        h('form',{className:'jv-page',onSubmit:e=>{e.preventDefault();setClosed(null);setEntered(e.currentTarget.elements.caseId.value.trim())}},
          h('label',{className:'jv-field'},'案件编号',h('input',{name:'caseId',required:true,defaultValue:entered})),
          h('button',{type:'submit'},'打开本案可视化板')),
      h(NlvTimelineSection,{api,key:'workbench-'+props?.activeThreadId,threadId:props?.activeThreadId}),
      h(TimelineJob,{api,attachSourcePage:props?.attachSourcePage,key:'timeline-'+props?.activeThreadId,threadId:props?.activeThreadId}),
      h(SelfprintPanel,{key:'print-'+props?.activeThreadId,threadId:props?.activeThreadId,api}),
      h(SceneLibrary,{key:'library-'+props?.activeThreadId,threadId:props?.activeThreadId,api}),
      h(RedrawSection,{key:'redraw-'+props?.activeThreadId,threadId:props?.activeThreadId,api}),
      h(ChartDirectory,{key:'charts-'+props?.activeThreadId,threadId:props?.activeThreadId,api}),
      h(FactBoardSection,{key:'factboard-'+props?.activeThreadId,threadId:props?.activeThreadId,caseId}),
      h(AdvancedScripts,{key:props?.activeThreadId,threadId:props?.activeThreadId}),
      h(LegacyVizPage,{threadId:props?.activeThreadId,key:props?.activeThreadId})))
  }
  /* P09-W05（A0414/A0792）：呈报简表区块——事实/争点选择表（直接读 cases 已确认事实
   * 快照并自行生成 claimId）→ POST /api/juscite-docs/brief/build（回显遗漏清单与来源/
   * 未核图转录限制）→ 导出（逐格式状态/字体替换）→ 产物经认证 Blob 下载并页内预览。 */
  function BriefSection({caseId,threadId}){
    const [snapshot,setSnapshot]=useState(null)
    const [claims,setClaims]=useState([])
    const [selected,setSelected]=useState({})
    const [issues,setIssues]=useState({})
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [buildResult,setBuildResult]=useState(null),[exportResult,setExportResult]=useState(null),[preview,setPreview]=useState('')
    const runtime=(path,body)=>window.jusciteRuntimeRequest||window.dsGui.runtimeRequest(path,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body))
    const docsRequest=async(path,body)=>{
      const response=await runtime('/v1/dsh/plugin-api/api/juscite-docs/'+path,body)
      const value=JSON.parse(response.body)
      if(!response.ok||value.ok===false)throw new Error(value.error||value.message||'呈报简表操作未完成')
      return value
    }
    async function load(){
      if(!caseId){setError('请先打开案件（案件编号）；简表直接读 cases 已确认事实快照');return}
      setBusy(true);setError('');setNotice('')
      try{
        const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-cases/facts/export','POST',JSON.stringify({caseId}))
        const value=JSON.parse(response.body)
        if(!response.ok||value.ok===false)throw new Error(value.error||value.message||'事实快照读取失败')
        const cf=value.casefile||{}
        const mats=Object.fromEntries((cf.materials||[]).map(m=>[String(m.mid),m]))
        const issueOf=Object.fromEntries((cf.issues||[]).filter(i=>i&&i.fid).map(i=>[String(i.fid),String(i.issue||'')]))
        const list=(cf.facts||[]).map((f,i)=>{
          const m=mats[String(f.mid)]||{}
          const src=f.evidence_no||String(m.name||'').replace(/^\d{10,}[_-]/,'').replace(/\.(pdf|docx?|jpe?g|png|txt|md)$/i,'')
          return {claimId:'claim:'+String(f.fid||i+1),fid:String(f.fid||''),date:f.date||'',date_certainty:f.date_certainty||'',
            item:f.item||'',content:f.content||'',source:src,issue:issueOf[String(f.fid)]||'',medium:f.medium||'text',evidence_status:f.evidence_status||''}
        })
        setSnapshot({revision:value.revision??cf.snapshot?.revision??null,caseTitle:cf.case?.title||caseId})
        setClaims(list)
        setSelected(Object.fromEntries(list.map(c=>[c.claimId,true])))
        setIssues(Object.fromEntries(list.map(c=>[c.claimId,c.issue])))
        setBuildResult(null);setExportResult(null);setPreview('')
      }catch(e){if(live.current)setError(e.message)}finally{if(live.current)setBusy(false)}
    }
    const live=useRef(true)
    useEffect(()=>{live.current=true;void load();return()=>{live.current=false}},[caseId])
    const act=async work=>{setBusy(true);setError('');setNotice('');try{await work()}catch(e){if(live.current)setError(e.message)}finally{if(live.current)setBusy(false)}}
    const build=()=>act(async()=>{
      const picked=claims.filter(c=>selected[c.claimId])
      const fids=picked.map(c=>c.fid).filter(Boolean)
      if(!fids.length)throw new Error('至少选择一条事实')
      const issueRows=picked.map(c=>({fid:c.fid,issue:String(issues[c.claimId]||'').trim()})).filter(r=>r.issue)
      const value=await docsRequest('brief/build',{caseId,selection:{fids,issues:issueRows}})
      setBuildResult(value);setExportResult(null)
      const first=(value.svg||[])[0]
      setPreview(first?'data:image/svg+xml;base64,'+first.contentBase64:'')
      setNotice('简表已生成：'+value.pages+' 页 / '+value.rows.length+' 条事实（已落档 docs 同库 CAS）')
    })
    const exportBrief=formats=>act(async()=>{
      if(!buildResult)throw new Error('先生成简表')
      const value=await docsRequest('brief/export',{caseId,buildId:buildResult.buildId,formats})
      setExportResult(value)
      const png=(value.formats?.png?.documentIds||[]).find(x=>x.contentBase64)
      if(png)setPreview('data:image/png;base64,'+png.contentBase64)
      setNotice('导出：'+Object.entries(value.formats).map(([k,v])=>k+'='+v.status).join('，'))
    })
    const download=item=>{
      if(!item?.contentBase64){setError('没有可下载的产物字节');return}
      const bytes=Uint8Array.from(atob(item.contentBase64),c=>c.charCodeAt(0))
      const mime=/\.svg$/i.test(item.filename)?'image/svg+xml':/\.png$/i.test(item.filename)?'image/png':/\.pdf$/i.test(item.filename)?'application/pdf':'application/octet-stream'
      const url=URL.createObjectURL(new Blob([bytes],{type:mime}))
      const link=document.createElement('a');link.href=url;link.download=item.filename;link.click()
      setTimeout(()=>URL.revokeObjectURL(url),2000)
    }
    const buildFiles=buildResult?(buildResult.svg||[]):[]
    const exportFiles=exportResult?Object.values(exportResult.formats||{}).flatMap(v=>v.documentIds||[]):[]
    const fontSubs=exportResult?.fonts?.substitutions||exportResult?.fonts?.canvas||[]
    return h('section',{className:'jv-page jv-brief','aria-label':'呈报简表','data-brief-section':'true'},
      h('header',{className:'jv-header'},h('div',null,h('h1',null,'呈报简表（A4 四列）'),
        h('p',null,'选定事实与争点生成四列呈报简表：页脚连号、红仅争点组、遗漏清单与来源限制随同次导出可观察；导出的 PDF/PNG/Word 落档 docs 同库 CAS。')),
        h('button',{type:'button',disabled:busy,onClick:()=>act(load)},busy?'处理中…':'重新读取事实快照')),
      !caseId&&h('p',{className:'jv-empty'},'请先输入案件编号并打开本案可视化板（或选择已绑定案件的对话）。'),
      error&&h('p',{role:'alert',className:'jv-error'},error),
      notice&&h('p',{role:'status',className:'jv-notice'},notice),
      snapshot&&h('p',{className:'jv-muted','data-snapshot-revision':String(snapshot.revision??'')},'案件：'+snapshot.caseTitle+' · 事实快照 r'+(snapshot.revision??'?')+' · '+claims.length+' 条待选'),
      claims.length>0&&h('section',{'aria-label':'事实与争点选择'},
        claims.map(c=>h('fieldset',{key:c.claimId,'data-claim-id':c.claimId},
          h('legend',null,c.claimId+' · '+c.item),
          h('label',{className:'jv-check'},h('input',{type:'checkbox',checked:!!selected[c.claimId],'aria-label':c.claimId+' 选入简表',onChange:e=>setSelected(prev=>({...prev,[c.claimId]:e.target.checked}))}),' 选入简表 '+c.fid+'（'+c.date+'）'),
          h('label',{className:'jv-field'},'争点分组',h('input',{value:issues[c.claimId]||'','aria-label':c.claimId+' 争点分组',maxLength:80,onChange:e=>setIssues(prev=>({...prev,[c.claimId]:e.target.value}))})),
          h('p',{className:'jv-muted'},'来源：'+(c.source||'（未挂来源）')+(c.medium==='image'?' · 读图转写（须对照原图）':'')+' · 正文：'+c.content.slice(0,60)))),
        h('div',{className:'jv-actions'},
          h('button',{type:'button',className:'jv-primary',disabled:busy,onClick:build},busy?'正在生成…':'生成简表'))),
      buildResult&&h('section',{'aria-label':'简表构建结果','data-build-id':buildResult.buildId},
        h('h2',null,'简表结果'),
        h('p',{className:'jv-muted'},'页数 '+buildResult.pages+' · 行数 '+buildResult.rows.length+' · 遗漏 '+buildResult.omitted.length+' 项 · 来源限制：'+((buildResult.limitations||[]).join('；')||'无')),
        h('p',{className:'jv-muted'},'遗漏清单：'+(buildResult.omitted.length?buildResult.omitted.map(o=>'序号'+o.no+'（'+o.item+'）未载：'+o.omitted).join(' / '):'无（正文为完整原文句）')),
        buildResult.unverifiedImages&&buildResult.unverifiedImages.length>0&&h('p',{className:'jv-muted'},'未核图转录限制：'+buildResult.unverifiedImages.map(x=>'序号'+x.no+' '+x.item+'：'+x.limitation).join('；')),
        h('p',{className:'jv-muted'},'来源索引：'+(buildResult.sources||[]).join('；')+' · 页脚：'+(buildResult.footer||'')),
        h('div',{className:'jv-actions'},
          h('button',{type:'button',className:'jv-primary',disabled:busy,onClick:()=>exportBrief(['svg','pdf','png','word'])},busy?'正在导出…':'导出'),
          buildFiles.map(f=>h('button',{type:'button',key:f.filename,onClick:()=>download(f)},'下载 '+f.filename))),
        preview&&h('div',{className:'jv-canvas'},h('img',{src:preview,alt:'呈报简表预览'})),
        h('details',null,h('summary',null,'构建完整 JSON'),h('pre',{style:{overflow:'auto',maxHeight:260}},JSON.stringify({...buildResult,svg:undefined},null,2)))),
      exportResult&&h('section',{'aria-label':'简表导出结果'},
        h('h2',null,'导出结果'),
        Object.entries(exportResult.formats||{}).map(([format,row])=>h('p',{key:format,'data-export-format':format,'data-export-status':row.status},
          format+'：'+row.status+(row.code?'（'+row.code+'）':'')+(row.engine?' · '+row.engine:'')+(row.error?' · '+row.error:'')+
          (row.files&&row.files.length?' · 文件 '+row.files.join('、'):''))),
        h('p',{className:'jv-muted'},'字体替换清单：'+(fontSubs.length?fontSubs.map(f=>(f.original||'')+'→'+(f.actual||'')+(f.kind?'（'+f.kind+'）':'')).join('；'):'无（按原族可用）')),
        (exportResult.notes||[]).map((note,i)=>h('p',{key:i,className:'jv-muted'},note)),
        exportFiles.length>0&&h('div',{className:'jv-downloads'},exportFiles.map((f,i)=>h('button',{type:'button',key:f.filename||i,onClick:()=>download(f)},'下载 '+(f.filename||f.documentId)))),
        h('details',null,h('summary',null,'导出完整 JSON'),h('pre',{style:{overflow:'auto',maxHeight:260}},JSON.stringify(exportResult,null,2)))))
  }
  /* P09-W02：关系求解工作台。当前关系视图的 entities/relations 转成可编辑副本，
   * 经 viz-run/start 的 relationSpec 交随包 make.py --workbench（固定技能脚本、需勾选确认），
   * 轮询 viz-run/status 显示查表路径/阶段/G 判据/补救；完成后经 viz-run/artifact 取回并下载 SVG/PNG。 */
  function RelationWorkbenchSection({threadId,title,entities,relations,close}){
    const [task,setTask]=useState(null), [error,setError]=useState(''), [starting,startPending]=useState(false)
    const [agreed,agree]=useState(false), [budget,setBudget]=useState('300')
    const [draft,setDraft]=useState(''), [preview,setPreview]=useState('')
    const active=task?.status==='running'
    const query=runId=>new URLSearchParams({threadId,runId})
    function loadInput(){
      setDraft(JSON.stringify({title:title||'关系图',nodes:entities.map(n=>({id:n.id,name:n.label,kind:n.kind==='property'?'客体':'主体'})),
        edges:relations.map(r=>({from:r.source,to:r.target,label:r.label}))},null,2))
      agree(false)
    }
    useEffect(()=>{loadInput()},[])
    let scale={n:0,maxdeg:0}
    try{
      const parsed=JSON.parse(draft), ns=Array.isArray(parsed?.nodes)?parsed.nodes:[], es=Array.isArray(parsed?.edges)?parsed.edges:[]
      const degree={}
      for(const e of es){degree[e?.from]=(degree[e?.from]||0)+1;degree[e?.to]=(degree[e?.to]||0)+1}
      scale={n:ns.length,maxdeg:Math.max(0,...Object.values(degree))}
    }catch{}
    const outOfTable=scale.n>16||scale.maxdeg>12
    async function file(runId,name){
      const result=await api('viz-run/artifact?'+query(runId)+'&encoding=base64&name='+encodeURIComponent(name))
      return result.contentBase64
    }
    useEffect(()=>{
      if(!active)return
      let stopped=false,timer
      const tick=async()=>{
        try{
          const value=await api('viz-run/status?'+query(task.runId))
          if(stopped)return
          setTask(value)
          if(value.status==='running')timer=setTimeout(tick,600)
        }catch(e){if(!stopped)setError(e.message)}
      }
      tick()
      return ()=>{stopped=true;clearTimeout(timer)}
    },[task?.runId,active])
    useEffect(()=>{
      let stopped=false
      const svg=task?.files?.find(name=>name.endsWith('.svg'))
      if(svg)file(task.runId,svg).then(data=>{if(!stopped)setPreview('data:image/svg+xml;base64,'+data)}).catch(e=>{if(!stopped)setError(e.message)})
      return ()=>{stopped=true}
    },[task?.runId,task?.status])
    async function act(fn){setError('');try{await fn()}catch(e){setError(e.message)}}
    async function solve(planOnly){
      startPending(true)
      try{
        const relationSpec={...JSON.parse(draft),planOnly}
        const result=await api('viz-run/start',{threadId,confirmed:agreed,relationSpec,timeoutSeconds:Number(budget)})
        setPreview('')
        setTask({...result,status:'running'})
      }finally{startPending(false);agree(false)}
    }
    async function download(name){
      const data=await file(task.runId,name)
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]))
      link.download=name
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),5000)
    }
    const r=task?.relation,index=r?.index,stage=task?.stdoutTail?.split('\n').filter(line=>/^(INDEX|SOLVE|GUARD|REPAIR)/.test(line)).at(-1)
    return h('section',{'aria-label':'关系求解工作台'},
      h('h2',null,'关系求解工作台'),
      h('p',null,'下方关系视图保留原底稿。可在副本内调整节点和连线。相同两点多条关系请保留当前视图，或核实后经真实客体拆线、合并标注。请勿虚构客体。'),
      h(RelationFullChain,{threadId,draft,agreed,agree,budget}),
      h('fieldset',{disabled:starting||active},
        h('button',{onClick:loadInput},'从当前关系视图重新取数'),
        h('label',{className:'jv-field'},'主体与关系副本 JSON',h('textarea',{rows:12,value:draft,onChange:e=>{setDraft(e.target.value);agree(false)}})),
        outOfTable&&h('p',{role:'note'},'当前草稿规模：节点 '+scale.n+'、单主体最多关系 '+scale.maxdeg+'。超出布局索引表（节点>16 或单主体关系>12，含节点>17 或 maxdeg>13）时将走具名超范围分支 relation_out_of_range，不冒已穷举；请按争点拆图，或返回当前关系视图。'),
        h('label',null,'时限（秒）',h('input',{type:'number',min:5,max:1800,value:budget,onChange:e=>{setBudget(e.target.value);agree(false)}})),
        h('label',{className:'jv-check'},h('input',{type:'checkbox',checked:agreed,onChange:e=>agree(e.target.checked)}),'已核实本次输入，同意在本机运行随包关系图脚本'),
        !threadId&&h('p',null,'请先选择已绑定工作区的对话。'),
        h('button',{disabled:!threadId||!agreed,onClick:()=>act(()=>solve(true))},'仅查表'),
        h('button',{disabled:!threadId||!agreed,onClick:()=>act(()=>solve(false))},'求解'),
        h('button',{onClick:close},'返回当前关系视图')),
      error&&h('p',{role:'alert'},error),
      task&&h('div',null,
        h('p',{role:'status'},'本次提交 · '+task.status+' '+(active?task.stage||stage||'查表中':task.error||'')),
        active&&h('button',{onClick:()=>act(async()=>setTask(await api('viz-run/cancel',{threadId,runId:task.runId})))},'取消求解'),
        index?.n&&h('p',null,[index.source||'未命中','节点 '+index.n,'最大度 '+index.maxdeg,'边 '+index.edgecount,index.coarseKey,index.note,r.elapsedMs+' ms',r.cacheHit?'复用布局':''].filter(Boolean).join(' · ')),
        task.error&&h('p',{role:'alert'},'未通过，请核实明细。未过检的图仅为草稿。超范围或有孤立点时请按争点拆图，或返回当前关系视图。'),
        ...[...r?.repairs||[]].map(row=>h('p',{key:row.tier},row.tier+' · '+row.reasons+' · '+row.elapsedMs+' ms · 交叉 '+row.cross)),
        preview&&h('img',{alt:'本次关系图预览',src:preview,style:{maxWidth:'100%'}}),
        ...[...task.files||[]].map(name=>h('button',{key:name,onClick:()=>act(()=>download(name))},'下载 '+name)),
        h('ul',null,...[...r?.checks||[]].map(row=>h('li',{key:row.name},row.name+' · '+(row.warn?'提示':row.ok?'通过':'失败')+' · '+row.msg))),
        h('details',null,h('summary',null,'本次运行完整 JSON'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},JSON.stringify(task,null,2)))))
  }
  /* P09-W53（A1311/A0787/A0788/A0789/A0790/A1154）：一条命令全链（叠在 P09-W02 工作台顶部）。
   * 点一次分阶段跑固定随包脚本，阶段间经 @material:viz-runs/<runId>/<file> 传递：
   * relationSpec(planOnly) 由运行器把关系落档 viz-runs/<runId>/relation.json（兼具名规模判断）
   * → ask.py trim 第〇轮问轮（超限才问；trim 逐轮追加 dropped）→ ask.py ask 风格/强调/格式问轮
   * （ASK_JSON stable id 回填表单；只显式提交，无提交不出图；已记录风格不再重复问）
   * → ask.py resolve 出 choice.json（越界具名报错不猜）→ make.py 全链（布局→渲染→风格→格式→
   * G/E→trace/指纹/交付说明）。每阶段真实状态与日志可见；交付说明 draft: true 时黄条
   * 『草稿/partial，未过判据』；同输入重跑关联上次成功 runId 并比对布局结果；
   * 已答问轮与上次布局经 localStorage 重开一致；运行中可取消（停止实际子进程）。 */
  function RelationFullChain({threadId,draft,agreed,agree,budget}){
    const [steps,setSteps]=useState([]),[stage,setStage]=useState(null),[busy,setBusy]=useState(false)
    const [trimSel,setTrimSel]=useState([]),[marks,setMarks]=useState([])
    const [fmt,setFmt]=useState('svg,pptx'),[shape,setShape]=useState('auto'),[styleNo,setStyleNo]=useState('4')
    const [dropped,setDropped]=useState(''),[products,setProducts]=useState(null)
    const [error,setError]=useState(''),[notice,setNotice]=useState(''),[jsonOpen,setJsonOpen]=useState(false)
    const store='juscite-relation-chain:'+threadId
    const [answers,setAnswers]=useState(()=>{try{return JSON.parse(localStorage.getItem(store)||'null')}catch{return null}})
    const [last,setLast]=useState(()=>{try{return JSON.parse(localStorage.getItem('juscite-relation-chain-last:'+threadId)||'null')}catch{return null}})
    const query=runId=>new URLSearchParams({threadId,runId})
    const setStep=(runId,patch)=>setSteps(prev=>prev.map(r=>r.runId===runId?{...r,...patch}:r))
    async function waitRun(runId,label){
      for(;;){
        const value=await api('viz-run/status?'+query(runId))
        setStep(runId,{status:value.status,tail:String(value.stdoutTail||'')+(value.stderrTail?'\n'+value.stderrTail:''),error:value.error})
        if(value.status!=='running')return value
        await new Promise(r=>setTimeout(r,600))
      }
    }
    async function startWait(label,body){
      const started=await api('viz-run/start',{threadId,confirmed:true,timeoutSeconds:Number(budget),...body})
      setSteps(prev=>[...prev,{label,runId:started.runId,status:'running',tail:''}])
      const rec=await waitRun(started.runId,label)
      if(rec.status!=='done'){
        const tail=String(rec.stderrTail||rec.stdoutTail||'').trim().split(/\r?\n/).filter(Boolean).at(-1)||''
        throw new Error(label+'未完成：'+(rec.error||rec.status)+(tail?' · '+tail:''))
      }
      return rec
    }
    const askJson=(rec,what)=>{
      const line=String(rec.stdoutTail||'').split(/\r?\n/).find(l=>l.startsWith('ASK_JSON '))
      if(!line)throw new Error(what+'没有返回问题清单（ASK_JSON 缺失）')
      return JSON.parse(line.slice('ASK_JSON '.length))
    }
    const keyOf=(ans)=>JSON.stringify([draft.trim(),ans.style,ans.fmt,ans.shape])
    async function beginChain(){
      setError('');setNotice('');setProducts(null);setSteps([]);setStage(null);setJsonOpen(false);setBusy(true);agree(false)
      try{
        const spec=JSON.parse(draft)
        const rec=await startWait('落档与规模判断',{relationSpec:{...spec,planOnly:true,slug:'chain'}})
        await trimStage('viz-runs/'+rec.runId+'/relation.json')
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    async function trimStage(rel){
      const rec=await startWait('第〇轮裁剪问轮',{skill:'viz-legal-relation-master',script:'scripts/ask.py',args:['trim','@material:'+rel]})
      const q=askJson(rec,'第〇轮裁剪')
      if(q.options){setTrimSel([]);setStage({phase:'trim',rel,q});return}
      await askStage(rel)
    }
    async function submitTrim(keep){
      const q=stage?.q;if(!q)return
      setBusy(true)
      try{
        const rec=await startWait('第〇轮裁剪确认',{skill:'viz-legal-relation-master',script:'scripts/ask.py',
          args:['trim','@material:'+stage.rel,q.what==='node'?'--keep':'--keep-edges',keep,'--out','trimmed.json']})
        const m=String(rec.stdoutTail||'').match(/未入图累计[^\n]*/)
        if(m)setDropped(m[0])
        setStage(null)
        await trimStage('viz-runs/'+rec.runId+'/trimmed.json')
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    async function askStage(rel){
      const rec=await startWait('交互问轮（风格/强调/格式）',{skill:'viz-legal-relation-master',script:'scripts/ask.py',args:['ask','@material:'+rel]})
      setStage({phase:'ask',rel,q:askJson(rec,'交互问轮')});setMarks([]);setFmt('svg,pptx');setShape('auto');setStyleNo('4')
    }
    async function submitAnswers(){
      const q=stage?.q;if(!q)return
      setBusy(true)
      try{
        const rounds=Object.fromEntries(q.rounds.map(r=>[r.kind,r]))
        const style=answers?.style||rounds.style.options.find(o=>String(o.no)===styleNo)?.style
        if(!style)throw new Error('请选择交付对象（风格）')
        const markArg=style==='奇川风'&&marks.length?['--mark',marks.join(',')]:[]
        const rec=await startWait('resolve 出 choice',{skill:'viz-legal-relation-master',script:'scripts/ask.py',
          args:['resolve','@material:'+stage.rel,'--style',style,...markArg,'--formats',fmt,'--out','choice.json']})
        const line=String(rec.stdoutTail||'').split(/\r?\n/).find(l=>l.startsWith('{"style"'))
        const choice=line?JSON.parse(line):null
        const ans={style,label:choice?.label||'',fmt,shape,runId:rec.runId}
        setAnswers(ans);try{localStorage.setItem(store,JSON.stringify(ans))}catch{}
        const rel=stage.rel;const key=keyOf(ans)
        const hint=last&&last.key===key?'同输入重跑：上次成功 runId '+last.runId.slice(0,8)+'，布局结果应与上次一致':''
        if(hint)setNotice(hint)
        await makeStage(rel,rec.runId,ans,key)
        setStage(null)
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    async function makeStage(rel,choiceRunId,ans,key){
      const rec=await startWait('make 全链（布局→渲染→风格→格式→G/E→trace/指纹/交付说明）',
        {skill:'viz-legal-relation-master',script:'scripts/make.py',
         args:['@material:'+rel,'--out','out','--choice','@material:viz-runs/'+choiceRunId+'/choice.json',
               '--formats',ans.fmt,'--shape',ans.shape,'--name','chain']})
      const tail=String(rec.stdoutTail||''),files=rec.files||[]
      const layout=(tail.match(/布局：[^\n]*/)||[])[0]||''
      const isDraft=/draft: true/.test(tail)
      const pick=suffix=>files.find(f=>f.endsWith(suffix))||null
      const product={runId:rec.runId,files,layout,isDraft,
        trace:pick('-trace.json'),delivery:pick('-delivery.txt'),fingerprint:pick('-fingerprint.json'),
        delivered:(tail.match(/^交付：(.+)$/m)||[])[1]||'',
        undelivered:[...tail.matchAll(/^未交付：([^，]+)，(.+)$/gm)].map(m=>({fmt:m[1].trim(),why:m[2].trim()})),
        echecks:[],route:''}
      // E 判据/路线判据逐条在 checks.txt（stdout 只有结论行）：真实回读后展示
      const checksName=pick('-checks.txt')
      if(checksName){try{
        const b64=(await api('viz-run/artifact?'+query(rec.runId)+'&encoding=base64&name='+encodeURIComponent(checksName))).contentBase64
        const ct=new TextDecoder().decode(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)))
        product.echecks=[...ct.matchAll(/^\[导出物判据 (\w+)\] (通过|未过)$/gm)].map(m=>({fmt:m[1],ok:m[2]==='通过'}))
        product.route=(ct.match(/^\[路线判据\].*$/m)||[])[0]||''
      }catch(e){setError(e.message)}}
      const svg=files.find(f=>f.startsWith('out/')&&f.endsWith('.svg'))
      if(svg){try{
        const data=await api('viz-run/artifact?'+query(rec.runId)+'&encoding=base64&name='+encodeURIComponent(svg))
        product.preview='data:image/svg+xml;base64,'+data.contentBase64
      }catch(e){setError(e.message)}}
      setProducts(product)
      if(last&&last.key===key)setNotice(last.layoutLine===layout?'同输入重跑：布局结果与上次一致（上次 '+last.runId.slice(0,8)+'）':'同输入重跑：布局与上次不同，请核对材料')
      const next={key,runId:rec.runId,layoutLine:layout}
      setLast(next);try{localStorage.setItem('juscite-relation-chain-last:'+threadId,JSON.stringify(next))}catch{}
    }
    async function download(name){
      try{
        const data=await api('viz-run/artifact?'+query(products.runId)+'&encoding=base64&name='+encodeURIComponent(name))
        const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0))]))
        const link=document.createElement('a');link.href=url;link.download=name.split('/').at(-1);link.click()
        setTimeout(()=>URL.revokeObjectURL(url),3000)
      }catch(e){setError(e.message)}
    }
    async function cancelActive(){
      const run=[...steps].reverse().find(s=>s.status==='running')
      if(!run)return
      try{await api('viz-run/cancel',{threadId,runId:run.runId})}catch(e){setError(e.message)}
    }
    function clearStyle(){setAnswers(null);try{localStorage.removeItem(store)}catch{}}
    const rounds=stage?.phase==='ask'?Object.fromEntries(stage.q.rounds.map(r=>[r.kind,r])):null
    const effStyle=answers?.style||(rounds?rounds.style.options.find(o=>String(o.no)===styleNo)?.style:null)
    const other=products?products.files.filter(f=>![products.trace,products.delivery,products.fingerprint].includes(f)):[]
    return h('div',{'data-fullchain':'true','aria-label':'一条命令全链'},
      h('div',{className:'jv-actions'},
        h('button',{type:'button','data-fullchain-start':true,disabled:!threadId||!agreed||busy,onClick:beginChain},'一条命令全链'),
        busy&&h('button',{type:'button','data-fullchain-cancel':true,onClick:cancelActive},'取消当前阶段'),
        !threadId&&h('span',{className:'jv-muted'},'请先选择已绑定工作区的对话。')),
      answers?.style&&h('p',{className:'jv-muted','data-recorded-style':answers.style},'当前选择：风格 '+answers.style+(answers.label&&answers.label.indexOf('无（')!==0?' · 强调 '+answers.label:' · 强调 无（使用者未指定）')+' · 格式 '+answers.fmt+' · 版式 '+answers.shape,' ',h('button',{type:'button',onClick:clearStyle,style:{fontSize:12}},'清除已记录选择')),
      dropped&&h('p',{className:'jv-muted','data-dropped':true},dropped),
      notice&&h('p',{role:'status','data-chain-notice':true},notice),
      error&&h('p',{role:'alert','data-chain-error':true},error),
      stage?.phase==='trim'&&h('fieldset',{'data-trim-form':true,disabled:busy},
        h('legend',null,'第〇轮裁剪 · 留哪'+(stage.q.what==='node'?'几个模块（至多 '+stage.q.limit+' 个）':'几条关系（至多 '+stage.q.limit+' 条）')),
        stage.q.options.map(o=>h('label',{key:o.id,className:'jv-check'},
          h('input',{type:'checkbox','data-trim-option':o.id,checked:trimSel.includes(String(o.no)),
            onChange:e=>setTrimSel(prev=>e.target.checked?[...prev,String(o.no)]:prev.filter(x=>x!==String(o.no)))}),
          (o.suggested?'★':'　')+' '+o.no+' '+o.label)),
        h('div',{className:'jv-actions'},
          h('button',{type:'button','data-trim-submit':true,disabled:busy||!trimSel.length,onClick:()=>submitTrim(trimSel.join(','))},'提交裁剪并继续'),
          h('button',{type:'button',disabled:busy,onClick:()=>submitTrim('全部')},'全部保留（会慢很多）'))),
      stage?.phase==='ask'&&rounds&&h('fieldset',{'data-ask-form':true,disabled:busy},
        h('legend',null,'交互问轮'),
        !answers?.style&&h('div',{role:'radiogroup','aria-label':'交付对象'},
          rounds.style.options.map(o=>h('label',{key:o.id,className:'jv-check'},
            h('input',{type:'radio',name:'chain-style','data-style-option':o.id,checked:styleNo===String(o.no),onChange:()=>setStyleNo(String(o.no))}),
            o.no+' '+o.who+(o.use?'（'+o.use+'）':'')+'→ '+o.style))),
        answers?.style&&h('p',{className:'jv-muted'},'风格已记录为「'+answers.style+'」，不再重复问。'),
        effStyle==='奇川风'&&h('div',null,
          h('p',null,'深红标在哪里？至多两处；不选即「无（使用者未指定）」。'),
          rounds.emphasis.options.map(o=>h('label',{key:o.id,className:'jv-check'},
            h('input',{type:'checkbox','data-mark-option':o.id,checked:marks.includes(String(o.no)),
              onChange:e=>setMarks(prev=>e.target.checked?[...prev,String(o.no)]:prev.filter(x=>x!==String(o.no)))}),
            o.no+' '+o.label))),
        h('label',{className:'jv-field'},'格式',
          h('select',{'data-chain-fmt':true,value:fmt,onChange:e=>setFmt(e.target.value)},
            h('option',{value:'svg,pptx'},'SVG + PPTX（默认）'),
            h('option',{value:'svg'},'仅 SVG'),
            h('option',{value:'svg,png'},'SVG + PNG'),
            h('option',{value:'svg,png,pptx,vsdx,drawio'},'全部五种'))),
        h('label',{className:'jv-field'},'版式',
          h('select',{'data-chain-shape':true,value:shape,onChange:e=>setShape(e.target.value)},
            h('option',{value:'auto'},'竖版（按读法排）'),
            h('option',{value:'wide'},'横版（16:9 课件页）'))),
        h('div',{className:'jv-actions'},
          h('button',{type:'button','data-chain-go':true,disabled:busy,onClick:submitAnswers},'提交答案并出图'))),
      steps.length>0&&h('div',{'data-chain-steps':true},steps.map(s=>h('p',{key:s.runId,role:'status','data-step':s.label,'data-step-status':s.status},
        s.label+' · '+s.runId.slice(0,8)+' · '+(s.status==='running'?'运行中':s.status==='done'?'完成':s.status+(s.error?'（'+s.error+'）':''))))),
      products&&h('section',{'aria-label':'全链产物','data-chain-products':true},
        products.isDraft
          ?h('p',{role:'alert','data-draft-banner':true,style:{background:'#FDF6E3',border:'1px solid #d97706',padding:'6px 10px',borderRadius:'6px'}},'草稿/partial，未过判据：产物可下载查看；判据全部通过才定稿交付')
          :h('p',{role:'status','data-final-banner':true},'判据全部通过，可定稿交付'),
        h('p',{'data-delivered':true},'交付：'+(products.delivered||'（无）')),
        products.undelivered.map(u=>h('p',{key:u.fmt,'data-undelivered':u.fmt},'未交付：'+u.fmt+' — '+u.why)),
        products.echecks.map(e=>h('p',{key:e.fmt,'data-echec':e.fmt},'导出物判据 '+e.fmt+'：'+(e.ok?'通过':'未过'))),
        products.route&&h('p',{className:'jv-muted','data-route-line':true},products.route),
        products.layout&&h('p',{className:'jv-muted','data-layout-line':true},products.layout),
        h('div',{className:'jv-actions'},
          products.trace&&h('button',{type:'button','data-dl-trace':true,onClick:()=>download(products.trace)},'下载出处索引'),
          products.delivery&&h('button',{type:'button','data-dl-delivery':true,onClick:()=>download(products.delivery)},'下载交付说明'),
          products.fingerprint&&h('button',{type:'button','data-dl-fingerprint':true,onClick:()=>download(products.fingerprint)},'下载指纹'),
          other.map(f=>h('button',{type:'button',key:f,onClick:()=>download(f)},'下载 '+f.split('/').at(-1)))),
        products.preview&&h('img',{alt:'全链关系图预览',src:products.preview,style:{maxWidth:'100%'}}),
        h('div',{className:'jv-actions'},h('button',{type:'button','data-chain-json':true,onClick:()=>setJsonOpen(v=>!v)},jsonOpen?'收起全链完整 JSON':'展开全链完整 JSON')),
        jsonOpen&&h('pre',{'data-chain-json-pre':true,style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:320,overflow:'auto'}},JSON.stringify({steps,make:products},null,2))))
  }
  /* P09-W51（A1158/A1312）：对抗主图页签。
   * 底稿选择下拉 → GET /api/juscite-cases/facts/claims（按 caseId 过滤；缺来源引用不上图、
   * 决定性>2 具名拒绝）→ 律师勾选确认 → viz-run/start（固定 skill/script，trialSpec 传投影矩阵）
   * → 轮询 viz-run/status：VIZ_STAGE 各阶段真实状态（check_claims/to_figure/render_main/
   * check_figure/cross_check）+ VIZ_RESULT 逐格式状态（单格式失败标红说明，不整体静默）
   * → 产物 viz-run/artifact 下载与预览；运行中可取消（viz-run/cancel）；完整 JSON 留在本页。 */
  function ConfrontationSection({caseId, threadId}){
    const [data,setData]=useState(null)
    const [selected,setSelected]=useState('')
    const [requestedFormats,setRequestedFormats]=useState('2')
    const [agreed,setAgreed]=useState(false)
    const [task,setTask]=useState(null)
    const [preview,setPreview]=useState('')
    const [busy,setBusy]=useState(false),[starting,setStarting]=useState(false)
    const [error,setError]=useState(''),[notice,setNotice]=useState('')
    const active=task?.status==='running'
    const query=runId=>new URLSearchParams({threadId:String(threadId||''),runId:String(runId||'')})
    const rawRequest=async(url,method='GET',body)=>{
      const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(url,method,body===undefined?undefined:JSON.stringify(body))
      let value;try{value=JSON.parse(response.body||'{}')}catch{value={}}
      return {ok:response.ok,status:response.status,value}
    }
    const load=async()=>{
      if(!caseId){setError('请先输入案件编号/打开本案案件页（按 caseId 读取事实底稿判断）');return}
      setBusy(true);setError('');setNotice('')
      try{
        const r=await rawRequest('/v1/dsh/plugin-api/api/juscite-cases/facts/claims?caseId='+encodeURIComponent(caseId),'GET')
        if(!r.ok||r.value.ok===false)throw new Error(r.value.message||r.value.error||r.value.code||'事实底稿判断读取失败')
        setData(r.value)
        if(!r.value.claims?.length)setNotice('本案事实底稿暂无诉请判断；先到 cases 事实底稿页填三标与来源引用。')
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    useEffect(()=>{load()},[caseId])
    useEffect(()=>{
      if(!active)return
      let stopped=false,timer
      const tick=async()=>{
        try{
          const value=await api('viz-run/status?'+query(task.runId))
          if(stopped)return
          setTask(value)
          if(value.status==='running')timer=setTimeout(tick,450)
        }catch(e){if(!stopped)setError(e.message)}
      }
      tick()
      return ()=>{stopped=true;clearTimeout(timer)}
    },[task?.runId,active])
    const svgName=(task?.files||[]).find(name=>name.endsWith('.svg'))
    useEffect(()=>{
      let stopped=false
      if(!svgName||!task?.runId)return
      api('viz-run/artifact?'+query(task.runId)+'&encoding=base64&name='+encodeURIComponent(svgName))
        .then(value=>{if(!stopped)setPreview('data:image/svg+xml;base64,'+value.contentBase64)})
        .catch(e=>{if(!stopped)setError(e.message)})
      return ()=>{stopped=true}
    },[svgName,task?.runId])
    const rejection=data?.rejection||(data?.violations?.length?{code:data.violations[0].code,message:data.violations[0].message}:null)||null
    const stages=(()=>{
      const rows=[]
      for(const line of String(task?.stdoutTail||'').split(/\r?\n/)){
        if(!line.startsWith('VIZ_STAGE '))continue
        try{rows.push(JSON.parse(line.slice('VIZ_STAGE '.length)))}catch{}
      }
      const last={};for(const row of rows)last[row.stage]=row
      return last
    })()
    const result=(()=>{
      let value=null
      for(const line of String(task?.stdoutTail||'').split(/\r?\n/)){
        if(!line.startsWith('VIZ_RESULT '))continue
        try{value=JSON.parse(line.slice('VIZ_RESULT '.length))}catch{}
      }
      return value
    })()
    async function generate(){
      if(!threadId){setError('请先选择已绑定工作区的对话后再生成');return}
      if(rejection){setError((rejection.code||'decisive_limit_exceeded')+': '+(rejection.message||rejection.error||'当前底稿不可出图'));return}
      if(!data?.trialInput){setError('当前底稿没有可出图的判断（或事实底稿未加载）');return}
      setStarting(true);setError('');setNotice('');setTask(null);setPreview('')
      try{
        const started=await api('viz-run/start',{threadId,confirmed:agreed,skill:'viz-trial-confrontation-master',script:'scripts/pipeline.py',trialSpec:{matrix:data.trialInput,formats:requestedFormats}})
        setTask({runId:started.runId,status:'running',stdoutTail:'',stderrTail:'',files:[]})
        setAgreed(false)
      }catch(e){setError(e.message)}finally{setStarting(false)}
    }
    async function cancel(){if(!task?.runId)return;try{setTask(await api('viz-run/cancel',{threadId,runId:task.runId}))}catch(e){setError(e.message)}}
    async function download(name){
      try{
        const value=await api('viz-run/artifact?'+query(task.runId)+'&encoding=base64&name='+encodeURIComponent(name))
        const bytes=Uint8Array.from(atob(value.contentBase64),c=>c.charCodeAt(0))
        const url=URL.createObjectURL(new Blob([bytes]))
        const link=document.createElement('a');link.href=url;link.download=name.split('/').at(-1);link.click()
        setTimeout(()=>URL.revokeObjectURL(url),3000)
      }catch(e){setError(e.message)}
    }
    const labelFor={claim:'请求方',defend:'抗辩方',neutral:'中立',unknown:'未定'}
    const chosen=(data?.claims||[]).find(c=>(selected||'all')==='all'||c.claimId===selected)
    return h('section',{className:'jv-page jv-confrontation','aria-label':'对抗主图','data-confrontation-section':true},
      h('header',{className:'jv-header'},h('div',null,h('h1',null,'庭审对抗主图（三栏）'),
        h('p',null,'从事实底稿的判断三标投影生成：左=提出请求的一方·中=法院审查·右=抗辩的一方；深红只作视觉标记、不证事实，未确认不出胜率或确定结论。一条命令跑 check_claims→to_figure→render_main→check_figure→cross_check。')),
        h('button',{type:'button',disabled:busy,onClick:load},busy?'读取中…':'重读底稿判断')),
      !caseId&&h('p',{className:'jv-empty'},'请先输入案件编号并打开本案可视化板（或选择已绑定案件的对话）。'),
      data&&h('label',{className:'jv-field'},'底稿选择',
        h('select',{'aria-label':'底稿选择',value:selected,onChange:e=>setSelected(e.target.value)},
          h('option',{value:''},'整份底稿（'+data.claims.length+' 条判断'+(data.trialInput?'':' · 不可出图')+'）'),
          data.claims.map(c=>h('option',{key:c.claimId,value:c.claimId},c.claimId+' · '+(c.item||'（未填事项）')+(c.sourceGap?'（缺来源）':''))))),
      data&&h('div',{'data-claims-summary':true,className:'jv-muted'},
        (data.groups||[]).map(g=>h('span',{key:g.group,'data-claim-group':g.group,style:{marginRight:12,color:g.over?'var(--ds-danger)':'inherit',fontWeight:g.over?700:400}},
          g.group+' · 决定性 '+g.decisive+'/'+(g.limit||2)+(g.over?'（>2 请裁剪）':''))),
        (data.excluded||[]).length>0&&h('span',{'data-source-gaps':data.excluded.length,style:{color:'var(--ds-danger)'}},'缺口（不上图）：'+data.excluded.map(x=>x.claimId).join('、')),
        data.checkFacts&&!data.checkFacts.ok&&h('span',{'data-check-facts':true,style:{color:'var(--ds-danger)',display:'block'}},'措辞检查：'+data.checkFacts.violations.map(v=>v.message).join('；'))),
      chosen&&h('p',{'data-claim-detail':chosen.claimId,className:'jv-muted'},chosen.claimId+' · 立场 '+(labelFor[chosen.stance]||chosen.stance)+' · 置信分档 '+chosen.confidenceTier+' · 方向 '+chosen.direction+' · 来源引用 '+(chosen.sourceRef||'（缺）')+' · 决定性 '+(chosen.decisive?'是':'否')),
      rejection&&h('p',{role:'alert','data-rejection':rejection.code,className:'jv-error'},(rejection.code||'decisive_limit_exceeded')+'：'+(rejection.message||rejection.error||'当前底稿不可出图；请先裁剪/补来源引用')) ,
      h('div',{className:'jv-actions'},
        h('label',{className:'jv-field',style:{margin:0}},'交付物',
          h('select',{'aria-label':'交付物格式',value:requestedFormats,disabled:active||starting,onChange:e=>setRequestedFormats(e.target.value)},
            h('option',{value:'2'},'对抗图 SVG（默认）'),
            h('option',{value:'1,2'},'分析表 Excel + 对抗图 SVG'),
            h('option',{value:'全部'},'全部（Excel + SVG + PNG）'))),
        h('label',{className:'jv-check'},h('input',{type:'checkbox','data-agree-confrontation':true,'aria-label':'确认运行对抗图管线',checked:agreed,onChange:e=>setAgreed(e.target.checked)}),'已核实本稿，同意在本机运行随包对抗图管线（不联网、不代作法律结论）'),
        h('button',{type:'button',className:'jv-primary',disabled:busy||starting||active||!agreed||!data||!!rejection,'data-generate-confrontation':true,onClick:generate},starting||active?'正在生成…':'生成三栏主图'),
        active&&h('button',{type:'button',disabled:false,'data-cancel-confrontation':true,onClick:cancel},'取消生成')),
      error&&h('p',{role:'alert',className:'jv-error'},error),
      notice&&h('p',{role:'status',className:'jv-notice'},notice),
      task&&h('div',{'data-trial-run':task.runId},
        h('p',{role:'status'},'本次运行 · '+String(task.status||'')+(task.error?'（'+task.error+'）':'')),
        Object.entries(stages).length>0&&h('ul',{'data-trial-stages':true},
          ['ingest','claims_count','check_claims','build_matrix','to_figure','render_main','rasterize','cross_check','check_figure'].map(name=>{
            const row=stages[name]
            return h('li',{key:name,'data-stage':name,'data-stage-status':row?row.status:'not_reached'},name+'：'+(row?row.status:'未达'))
          })),
        result&&h('div',{'data-trial-formats':true},
          Object.entries(result.formats||{}).map(([fmt,row])=>h('p',{key:fmt,'data-trial-format':fmt,'data-trial-status':row.status,
            role:row.status==='failed'?'alert':undefined,style:row.status==='failed'?{color:'var(--ds-danger)',fontWeight:700}:undefined},
            fmt+'：'+row.status+(row.code?'（'+row.code+'）':'')+(row.error?' · '+row.error:''))),
          result.checks&&Object.entries(result.checks).map(([name,row])=>h('p',{key:'c-'+name,'data-trial-check':name,'data-trial-check-status':row.status,
            ...(row.status==='failed'?{style:{color:'var(--ds-danger)',fontWeight:700}}:{className:'jv-muted'})},name+'：'+row.status+(row.code?'（'+row.code+'）':'')))),
        preview&&h('div',{className:'jv-canvas'},h('img',{src:preview,alt:'对抗主图预览'})),
        (task.files||[]).filter(name=>name.startsWith('out/')).length>0&&h('div',{className:'jv-downloads'},
          task.files.filter(name=>name.startsWith('out/')).map(name=>h('button',{type:'button',key:name,'data-trial-artifact':name,onClick:()=>download(name)},'下载 '+name.split('/').at(-1)))),
        h('details',null,h('summary',null,'本次运行完整 JSON'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:320,overflow:'auto'}},JSON.stringify({task,result},null,2)))))
  }
  function LegacyVizPage({threadId}) {
    const [solver,showSolver]=useState(false)
    const [type, setType] = useState('timeline'), [title, setTitle] = useState(''), [items, setItems] = useState([emptyItem('e1')])
    const [projection,setProjection]=useState(''),[perspective,setPerspective]=useState('plaintiff'),[includeScreened,setInclude]=useState([])
    const [sources, setSources] = useState([{ sid: 's1', document: '', locator: '', quote: '', medium: 'text' }]), [dual, setDual] = useState(false)
    const [laneLabels, setLaneLabels] = useState(['', '']), [laneConfirmed, setLaneConfirmed] = useState(false), [plan, setPlan] = useState(null)
    const [entities, setEntities] = useState([{ id: 'n1', label: '', kind: 'person' }]), [relations, setRelations] = useState([])
    const [steps, setSteps] = useState([{ id: 'step1', title: '', note: '', kind: 'start', branches: [] }])
    const [explicitEdges, setExplicitEdges] = useState(false), [edges, setEdges] = useState([])
    const [result, setResult] = useState(null), [preview, setPreview] = useState(''), [saved, setSaved] = useState([]), [selected, setSelected] = useState('')
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [zoom, setZoom] = useState(1)
    const sequence = useRef(0), currentRequest = useRef(''), cancelled = useRef(false), live = useRef(true)
    useEffect(() => { live.current = true; api('artifacts').then(value => { if (live.current) setSaved(value.items) }).catch(error => { if (live.current) setError(error.message) }); return () => { live.current = false } }, [])
    const refresh = async () => { const value = await api('artifacts'); if (live.current) setSaved(value.items) }
    const act = async work => { cancelled.current = false; setBusy(true); setError(''); setNotice(''); try { await work() } catch (error) { if (live.current && !cancelled.current) setError(error.message) } finally { if (live.current) setBusy(false) } }
    const field = (label, value, onChange, extra = {}) => h('label', { className: 'jv-field' }, label, h('input', { value, 'aria-label': label, onChange: event => onChange(event.target.value), ...extra }))
    const area = (label, value, onChange, extra = {}) => h('label', { className: 'jv-field' }, label, h('textarea', { value, rows: 3, 'aria-label': label, onChange: event => onChange(event.target.value), ...extra }))
    const button = (label, onClick, extra = {}) => h('button', { type: 'button', disabled: busy, onClick, ...extra }, label)
    const select = (label, value, options, onChange) => h('label', { className: 'jv-field' }, label, h('select', { value, 'aria-label': label, onChange: event => onChange(event.target.value) }, options.map(([id, label]) => h('option', { key: id, value: id }, label))))
    const changeItem = (index, key, value) => { setItems(previous => previous.map((row, n) => n === index ? { ...row, [key]: value } : row)); if (projection || !['title', 'note', 'src_sids', 'factualState'].includes(key)) setPlan(null) }
    const changeSource = (index, key, value) => { setSources(previous => previous.map((row, n) => n === index ? { ...row, [key]: value } : row)); if(projection)setPlan(null) }
    const changeStep = (index, key, value) => setSteps(previous => previous.map((row, n) => n === index ? { ...row, [key]: value } : row))
    function argumentsFor(planning = false) {
      if (type === 'relation_graph') return { title, entities, relations, formats: Object.keys(formats).filter(key => key !== 'trace') }
      if (type === 'flowchart') return { title, steps, ...(explicitEdges ? { edges } : {}), formats: Object.keys(formats).filter(key => key !== 'trace') }
      const validSources = planning ? sources.filter(row => row.document.trim() && row.locator.trim() && row.quote.trim()) : sources
      const ids = new Set(validSources.map(row => row.sid))
      const rows = items.map(({ kind, ...row }) => ({ ...row, lane: dual ? row.lane : 'a', ...(planning ? { src_sids: row.src_sids.filter(id => ids.has(id)) } : {}) }))
      return { title, protocol: 'capacity-v1', ...(projection?{projection,perspective,includeScreened:includeScreened.filter(id=>items.some(r=>r.id===id))}:{}), action: planning ? 'plan' : 'render', sources: validSources,
        lanes: dual ? [{ id: 'a', label: laneLabels[0], confirmed: laneConfirmed }, { id: 'b', label: laneLabels[1], confirmed: laneConfirmed }] : [{ id: 'a', label: '材料事项', confirmed: true }],
        events: rows.filter((_, index) => items[index].kind === 'event'), spans: rows.filter((_, index) => items[index].kind === 'period'), formats: Object.keys(formats) }
    }
    async function show(value) {
      setResult(value); setPreview(''); setZoom(1)
      const file = value.files.find(file => file.format === 'svg')
      if (file) { const content = await api('artifact?encoding=base64&file=' + encodeURIComponent(file.path.split(/[\\/]/).at(-1))); if (live.current) setPreview('data:image/svg+xml;base64,' + content.contentBase64) }
    }
    async function render(planning) {
      cancelled.current = false
      const requestId = 'viz-ui-' + ++sequence.current; currentRequest.current = requestId
      let value
      try { value = await api('render', { type, args: argumentsFor(planning), requestId }) }
      finally { currentRequest.current = '' }
      if (planning) { setPlan(value.plan); setNotice('版面已计算。按每项容量摘录原文，再生成图件。') }
      else { await show(value); await refresh(); setNotice('图件和输入已保存在本机。请对照原材料复核后使用。') }
    }
    async function download(file) {
      const content = await api('artifact?encoding=base64&file=' + encodeURIComponent(file.path.split(/[\\/]/).at(-1)))
      const bytes = Uint8Array.from(atob(content.contentBase64), char => char.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: content.mime }))
      const link = document.createElement('a'); link.href = url; link.download = content.filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    async function reopen() {
      const value = await api('artifact?file=' + encodeURIComponent(selected)), input = value.input
      setType(value.type); setTitle(input.title || ''); setPlan(null)
      if (value.type === 'timeline') {
        setProjection(input.projection||'');setPerspective(input.perspective||'plaintiff');setInclude(input.includeScreened||[])
        setSources(input.sources?.length ? input.sources : [{ sid: 's1', document: '', locator: '', quote: '', medium: 'text' }])
        setItems([...(input.spans || []).map((row, n) => ({ ...emptyItem(row.id || 'p' + (n + 1)), ...row, kind: 'period' })), ...(input.events || []).map((row, n) => ({ ...emptyItem(row.id || 'e' + (n + 1)), ...row, kind: 'event' }))])
        setDual(input.lanes?.length === 2); setLaneLabels(input.lanes?.map(row => row.label) || ['', '']); setLaneConfirmed(input.lanes?.every(row => row.confirmed) || false)
      } else if (value.type === 'relation_graph') { setEntities(input.entities.map(row => ({ kind: 'other', ...row }))); setRelations(input.relations || []) }
      else { setSteps(input.steps.map(row => ({ note: '', kind: 'process', branches: [], ...row }))); setExplicitEdges(Array.isArray(input.edges)); setEdges(input.edges || []) }
      await show(value.result); setNotice('已打开本机保存的图件与输入。修改时间或结构后请重新计算版面。')
    }
    return h('main', { className: 'jv-page' }, h('header', { className: 'jv-header' }, h('div', null, h('h1', null, '案件可视化'), h('p', null, '本机排图、原文溯源、可编辑交付。')), h('span', null, '本机保存')),
      h('nav', { className: 'jv-tabs', 'aria-label': '图件类型' }, Object.entries(types).map(([key, label]) => button(label, () => { setType(key); setPlan(null); setError('') }, { key, 'aria-pressed': type === key }))),
      button('关系求解工作台',()=>{showSolver(true);setType('relation_graph');setPlan(null)}),
      solver&&h(RelationWorkbenchSection,{threadId,title,entities,relations,close:()=>{setType('relation_graph');showSolver(false)}}),
      error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
      saved.length > 0 && h('section', { className: 'jv-saved' }, select('已保存图件', selected, [['', '选择本机图件'], ...saved.map(row => [row.file, row.title])], setSelected), button('打开图件与输入', () => act(reopen), { disabled: busy || !selected })),
      h('div', { className: 'jv-columns' }, h('section', { className: 'jv-editor' }, field('图题', title, setTitle, { maxLength: 80 }),
        type === 'timeline' ? h(React.Fragment, null,
          select('来源投影',projection,[['','常规时间图'],['working','工作时间轴'],['SoF','事实陈述'],['witness','证人准备']],v=>{setProjection(v);setPlan(null)}),
          projection&&select('重要性视角',perspective,[['plaintiff','原告'],['defendant','被告']],v=>{setPerspective(v);setPlan(null)}),
          plan?.projection&&h('aside',null,h('strong',null,'纳入 '+plan.projection.included+' / '+plan.projection.total+'，筛查排除 '+plan.projection.excludedScreening),
            h('p',null,'未读材料 '+plan.projection.unread.join('、')),
            plan.projection.includedRows.map(v=>h('p',{key:v.id},v.memberIds.join(' + ')+' · '+(v.importance||'未标')+' · '+v.src_sids.join('、'))),
            plan.projection.excluded.map(v=>h('p',{key:v.id},v.memberIds.join(' + ')+' · '+v.date+' · '+({screening:'保密或待核',internal:'内部日志',unread:'未读',conflicting_dates:'日期冲突',unconfirmed:'未确认发生'})[v.reason]))),
          h('details', { open: true }, h('summary', null, '1 · 原文与位置'), sources.map((source, index) => h('fieldset', { key: source.sid }, h('legend', null, `来源 ${index + 1}`),
            field(`来源${index + 1}材料名`, source.document, value => changeSource(index, 'document', value), { maxLength: 240 }), field(`来源${index + 1}页码或位置`, source.locator, value => changeSource(index, 'locator', value), { maxLength: 160 }),
            projection&&h(React.Fragment,null,
              ...[['sourceVersion','材料版本'],['pageSpan','页段'],['analysisSource','分析依据']].map(([k,label])=>field(label,source[k]||'',v=>changeSource(index,k,v))),
              select('来源类型',source.sourceFactType||'document',[['document','文书'],['testimony','证言'],['statement','陈述'],['internal','内部日志'],['unread','未读']],v=>changeSource(index,'sourceFactType',v)),
              select('筛查',source.screening||'pending',[['pending','待核'],['confidential','保密'],['cleared','通过']],v=>changeSource(index,'screening',v))),
            area(`来源${index + 1}原文`, source.quote, value => changeSource(index, 'quote', value), { maxLength: 8000 }), select(`来源${index + 1}介质`, source.medium, [['text', '文字材料'], ['image', '读图转写（须对照原图）']], value => changeSource(index, 'medium', value)))),
            button('添加来源材料', () => setSources(previous => [...previous, { sid: nextId('s', previous, 'sid'), document: '', locator: '', quote: '', medium: 'text' }]))),
          h('details', null, h('summary', null, '语义泳道'), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: dual, onChange: event => { setDual(event.target.checked); setPlan(null) } }), ' 使用两个已核实身份的泳道'), dual && h(React.Fragment, null,
            field('上方泳道身份', laneLabels[0], value => { setLaneLabels([value, laneLabels[1]]); setLaneConfirmed(false); setPlan(null) }, { maxLength: 20 }), field('下方泳道身份', laneLabels[1], value => { setLaneLabels([laneLabels[0], value]); setLaneConfirmed(false); setPlan(null) }, { maxLength: 20 }),
            h('p', null, '泳道表示已核实的材料主体；一方转述的内容仍属该方材料。'), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: laneConfirmed, onChange: event => { setLaneConfirmed(event.target.checked); setPlan(null) } }), ' 已核对两个身份'))),
          h('h2', null, '2 · 事项与期间'), items.map((row, index) => h('fieldset', { key: row.id }, h('legend', null, `事项 ${index + 1}`),
            select(`事项${index + 1}类型`, row.kind, [['event', '时点'], ['period', '期间']], value => changeItem(index, 'kind', value)),
            row.kind === 'period' ? h(React.Fragment, null, field(`事项${index + 1}开始日期`, row.start || '', value => changeItem(index, 'start', value), { type: 'date' }), field(`事项${index + 1}结束日期`, row.end || '', value => changeItem(index, 'end', value), { type: 'date' }), select(`事项${index + 1}末日口径`, row.endConvention, [['exclusive', '不含末日'], ['inclusive', '含末日']], value => changeItem(index, 'endConvention', value)))
              : field(`事项${index + 1}日期（不明可留空）`, row.date || '', value => changeItem(index, 'date', value), { type: 'date' }),
            dual && select(`事项${index + 1}归属`, row.lane || 'a', [['a', laneLabels[0] || '上方身份'], ['b', laneLabels[1] || '下方身份']], value => changeItem(index, 'lane', value)),
            field(`事项${index + 1}卡片文字`, row.title || '', value => changeItem(index, 'title', value), { maxLength: 60 }), area(`事项${index + 1}附注`, row.note || '', value => changeItem(index, 'note', value), { maxLength: 200 }),
            projection&&h(React.Fragment,null,
              ...[['eventKey','同一事件号'],['analysisSource','分析依据'],['plaintiff','原告重要性'],['defendant','被告重要性']].map(([k,label])=>field(label,row[k]||'',v=>changeItem(index,k,v))),
              projection!=='working'&&h('label',null,h('input',{type:'checkbox',checked:includeScreened.includes(row.id),onChange:e=>{setInclude(e.target.checked?[...includeScreened,row.id]:includeScreened.filter(id=>id!==row.id));setPlan(null)}}),'经复核特准纳入本项保密或待核材料')),
            h('label', { className: 'jv-field' }, '原文来源（可多选）', h('select', { multiple: true, size: Math.min(4, sources.length), value: row.src_sids || [], 'aria-label': `事项${index + 1}原文来源`, onChange: event => changeItem(index, 'src_sids', [...event.target.selectedOptions].map(option => option.value)) }, sources.map((source, n) => h('option', { key: source.sid, value: source.sid }, source.document || `来源 ${n + 1}`)))),
            h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: row.factualState === 'occurred', onChange: event => changeItem(index, 'factualState', event.target.checked ? 'occurred' : 'unreviewed') }), ' 已核对为发生的事实，日期与身份仍须人工确认'),
            plan?.capacities.find(value => value.id === row.id) && h('p', { className: 'jv-capacity' }, '本轮容量：卡片文字最多26字，附注最多56字；只删减原文，不添写事实。'),
            items.length > 1 && button(`移除事项 ${index + 1}`, () => { setItems(items.filter((_, n) => n !== index)); setPlan(null) }))),
          button('添加事项', () => { setItems(previous => [...previous, emptyItem(nextId('e', previous))]); setPlan(null) }, { disabled: busy || items.length >= 100 }),
          button('先计算版面与容量', () => act(() => render(true))), plan && h('p', { className: 'jv-capacity' }, `已按数据选择${{ dated: '日期比例轴', numbered: '等距编号轴', periods: '日期比例期间图' }[plan.mode]}。共${plan.capacities.length}项；不会补造缺失日期。`))
        : type === 'relation_graph' ? h(React.Fragment, null, h('h2', null, '实体'), entities.map((row, index) => h('fieldset', { key: row.id }, h('legend', null, `实体 ${index + 1}`), field(`实体${index + 1}名称`, row.label, value => setEntities(entities.map((item, n) => n === index ? { ...item, label: value } : item)), { maxLength: 40 }),
            select(`实体${index + 1}类型`, row.kind, [['person', '当事人'], ['org', '机构'], ['property', '财产'], ['event', '事件'], ['place', '场所'], ['other', '其他']], value => setEntities(entities.map((item, n) => n === index ? { ...item, kind: value } : item))))),
          button('添加实体', () => setEntities([...entities, { id: nextId('n', entities), label: '', kind: 'other' }])), h('h2', null, '关系'), relations.map((row, index) => h('fieldset', { key: index },
            select(`关系${index + 1}起点`, row.source, entities.map(item => [item.id, item.label || item.id]), value => setRelations(relations.map((item, n) => n === index ? { ...item, source: value } : item))), select(`关系${index + 1}终点`, row.target, entities.map(item => [item.id, item.label || item.id]), value => setRelations(relations.map((item, n) => n === index ? { ...item, target: value } : item))), field(`关系${index + 1}说明`, row.label, value => setRelations(relations.map((item, n) => n === index ? { ...item, label: value } : item)), { maxLength: 40 }), button(`移除关系 ${index + 1}`, () => setRelations(relations.filter((_, n) => n !== index))))), button('添加关系', () => setRelations([...relations, { source: entities[0].id, target: entities[1]?.id || '', label: '' }]), { disabled: busy || entities.length < 2 }))
        : h(React.Fragment, null,
          h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: explicitEdges, 'aria-label': '明确连接流程步骤', onChange: event => {
            setExplicitEdges(event.target.checked)
            if (event.target.checked && !edges.length) setEdges(steps.slice(1).map((row, i) => ({ source: steps[i].id, target: row.id, label: '' })))
          } }), ' 明确连接步骤：分叉、汇合与返回'),
          h('p', { className: 'jv-muted' }, explicitEdges ? '只绘制下方登记的连接，支持回到前一步或本步重试；不自动增加数组主链。命名侧支仍是终点。' : '按步骤顺序绘制主链，分支是命名终点。需要回接或并行汇合时开启明确连接。'),
          h('h2', null, '流程步骤'), steps.map((row, index) => h('fieldset', { key: row.id }, h('legend', null, `步骤 ${index + 1}`),
            select(`步骤${index + 1}类型`, row.kind, [['start', '起点'], ['process', '过程'], ['decision', '判断'], ['end', '终点']], value => changeStep(index, 'kind', value)), field(`步骤${index + 1}标题`, row.title, value => changeStep(index, 'title', value), { maxLength: 60 }), area(`步骤${index + 1}附注`, row.note, value => changeStep(index, 'note', value), { maxLength: 200 }),
            row.branches.map((branch, n) => h('div', { key: n, className: 'jv-branch' }, field(`步骤${index + 1}分支${n + 1}条件`, branch.label, value => changeStep(index, 'branches', row.branches.map((item, k) => k === n ? { ...item, label: value } : item)), { maxLength: 20 }), field(`步骤${index + 1}分支${n + 1}事项`, branch.title, value => changeStep(index, 'branches', row.branches.map((item, k) => k === n ? { ...item, title: value } : item)), { maxLength: 60 }), button(`移除分支 ${n + 1}`, () => changeStep(index, 'branches', row.branches.filter((_, k) => k !== n))))),
            button('添加本步分支', () => changeStep(index, 'branches', [...row.branches, { label: '', title: '', note: '' }]), { disabled: busy || row.branches.length >= 4 }), steps.length > 1 && button(`移除步骤 ${index + 1}`, () => {
              if (edges.some(edge => edge.source === row.id || edge.target === row.id) && !confirm('移除此步骤及其已登记连接？')) return
              setSteps(steps.filter((_, n) => n !== index)); setEdges(edges.filter(edge => edge.source !== row.id && edge.target !== row.id))
            }))), button('添加步骤', () => setSteps([...steps, { id: nextId('step', steps), title: '', note: '', kind: 'process', branches: [] }]), { disabled: busy || steps.length >= 60 }),
          explicitEdges && h('section', { 'aria-label': '流程连接' }, h('h2', null, '明确连接'), edges.map((row, index) => h('fieldset', { key: index }, h('legend', null, `连接 ${index + 1}`),
            select(`连接${index + 1}起点`, row.source, steps.map(step => [step.id, step.title || step.id]), value => setEdges(edges.map((edge, n) => n === index ? { ...edge, source: value } : edge))),
            select(`连接${index + 1}终点`, row.target, steps.map(step => [step.id, step.title || step.id]), value => setEdges(edges.map((edge, n) => n === index ? { ...edge, target: value } : edge))),
            field(`连接${index + 1}说明`, row.label, value => setEdges(edges.map((edge, n) => n === index ? { ...edge, label: value } : edge)), { maxLength: 40 }),
            button(`移除连接 ${index + 1}`, () => setEdges(edges.filter((_, n) => n !== index))))), button('添加流程连接', () => setEdges([...edges, { source: steps[0].id, target: steps[1]?.id || steps[0].id, label: '' }]), { disabled: busy || edges.length >= 200 }))),
        h('div', { className: 'jv-actions' }, button(busy ? '正在本机生成…' : '生成本机图件', () => act(() => render(false)), { className: 'jv-primary', disabled: busy || type === 'timeline' && !plan }), busy && currentRequest.current && button('取消生成', async () => {
          try { const value = await api('cancel', { requestId: currentRequest.current }); if (value.cancelled) { cancelled.current = true; setNotice('已取消，自有导出进程已结束。') } }
          catch (error) { setError(error.message) }
        }, { disabled: false })), h('p', { className: 'jv-muted' }, '所有输入、来源与图件留在本机。图形不认证事实，不代替法律判断。')),
      h('section', { className: 'jv-preview' }, h('h2', null, '预览与交付'), preview ? h(React.Fragment, null,
        h('p', { className: 'jv-muted' }, `当前图件：${result.title}。输入变动后请重新生成；下载对应这里显示的版本。`),
        h('div', { className: 'jv-actions' }, button('缩小预览', () => setZoom(Math.max(.25, zoom / 1.25))), button('放大预览', () => setZoom(Math.min(4, zoom * 1.25))), button('适合宽度', () => setZoom(1))),
        h('div', { className: 'jv-canvas' }, h('img', { src: preview, alt: result.title + ' 本机图件预览', style: { width: zoom * 100 + '%', maxWidth: 'none' } })),
        result.warnings?.map(warning => h('p', { key: warning, role: 'note', className: 'jv-muted' }, warning)), h('div', { className: 'jv-downloads' }, result.files.map(file => button('下载 ' + formats[file.format], () => act(() => download(file)), { key: file.format }))))
        : h('p', { className: 'jv-empty' }, '输入结构与来源后生成图件。时间线先算版面，再按容量摘录；这里会显示实际本机产物。'))))
  }
  const css = `.jv-page{padding:28px;max-width:1600px;margin:auto;color:var(--ds-text);font:inherit}.jv-page h1{font-size:24px;font-weight:600}.jv-page h2{font-size:17px;font-weight:600;margin:20px 0 12px}.jv-page p{line-height:1.6;font-size:13px}.jv-header{display:flex;justify-content:space-between;align-items:start;margin-bottom:24px}.jv-header p,.jv-header>span,.jv-muted{color:var(--ds-text-muted)}.jv-tabs,.jv-actions,.jv-downloads{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.jv-tabs{border-bottom:1px solid var(--ds-border);padding-bottom:12px}.jv-page button{font:inherit;font-size:13px;min-height:34px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card);cursor:pointer}.jv-page button:disabled{opacity:.45;cursor:default}.jv-page button[aria-pressed=true],.jv-primary{background:var(--ds-accent)!important;color:var(--ds-accent-foreground)!important}.jv-page :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}.jv-columns{display:grid;grid-template-columns:minmax(320px,440px) minmax(0,1fr);gap:32px}.jv-field{display:flex;flex-direction:column;gap:6px;margin:12px 0;font-size:13px}.jv-field input,.jv-field select,.jv-field textarea{width:100%;box-sizing:border-box;font:inherit;line-height:1.5;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px}.jv-field textarea{resize:vertical}.jv-page fieldset{min-width:0;border:1px solid var(--ds-border);border-radius:8px;padding:12px 16px;margin:16px 0}.jv-page legend{font-size:13px;font-weight:600;padding:0 4px}.jv-page summary{cursor:pointer;font-size:14px;margin-top:20px}.jv-check{font-size:13px;display:flex;gap:8px;align-items:start;margin:12px 0}.jv-check input{margin-top:3px}.jv-saved{display:flex;gap:12px;align-items:end;border-bottom:1px solid var(--ds-border);padding-bottom:16px;margin-bottom:20px}.jv-saved .jv-field{margin:0;flex:1;max-width:420px}.jv-canvas{overflow:auto;max-height:75vh;background:var(--ds-surface-subtle);border:1px solid var(--ds-border);padding:12px}.jv-canvas img{display:block;height:auto}.jv-capacity{background:var(--ds-surface-subtle);padding:10px;border-radius:6px;color:var(--ds-text-muted)}.jv-error,.jv-notice{padding:12px 16px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger);margin:12px 0}.jv-notice{border-color:var(--ds-text)}.jv-empty{padding:40px 24px;border:1px dashed var(--ds-border);color:var(--ds-text-muted)}.jv-preview,.jv-editor{min-width:0}.jv-branch{padding-left:16px;border-left:2px solid var(--ds-border)}@media(max-width:950px){.jv-columns{grid-template-columns:1fr}.jv-page{padding:20px}.jv-header{gap:16px}.jv-saved{align-items:stretch;flex-direction:column}.jv-canvas{max-height:65vh}}`
  export default { name: 'juscite-viz-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'case-visualization', id: 'case-visualization', scope: 'application', category: 'cases', label: '案件可视化', order: 60 }, props => h(VizPage,props))
  } }

/* P13-W182 案件看板：列出工作区 viz-runs 里的看板运行，装进沙箱 iframe 打开；
 * 页面里的导出经 viz-fact-board-save 消息交到这里按文件名分流（底稿写回 / 大事记 DOCX / 其余存回再下载）。 */
function FactBoardSection({threadId,caseId}){
  const [runs,setRuns]=useState([]),[selected,setSelected]=useState('')
  const [busy,lock]=useState(false),[error,warn]=useState(''),[notice,setNotice]=useState('')
  const host=useRef(null),board=useRef(null),meta=useRef(null)
  useEffect(()=>{
    let stop=false
    if(threadId) api('factboard/runs?threadId='+encodeURIComponent(threadId)).then(v=>{if(!stop)setRuns(v.runs||[])}).catch(e=>{if(!stop)warn(e.message)})
    return ()=>{stop=true;board.current?.destroy?.();board.current=null}
  },[threadId])
  const utf8=b64=>new TextDecoder().decode(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)))
  const download=(bytes,name)=>{
    const url=URL.createObjectURL(new Blob([bytes])),link=document.createElement('a')
    link.href=url;link.download=name;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),2000)
  }
  /* 大事记表 HTML → build_docx.js 渲染输入的行：丢弃只有一个单元格的线索标题行，取五格（序号不传）。 */
  const chronicleRows=html=>{
    const rows=[...new DOMParser().parseFromString(html,'text/html').querySelectorAll('tr')]
      .map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.trim())).filter(cells=>cells.length===5)
    return rows.map(([,date,item,content,note])=>({date,item,content,note_parts:note.split(/[；;]/).filter(Boolean)}))
  }
  async function save(filename,text,mime){
    const m=meta.current;if(!m)return
    try{
      if(filename.endsWith('.base.json')){
        const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-viz/factboard/save','POST',JSON.stringify({threadId,runId:m.runId,name:filename,text,mime,baseMtime:m.baseMtime}))
        const value=JSON.parse(response.body)
        if(!response.ok||value.ok===false){ setNotice(response.status===409?'底稿已被重新生成，请重新加载后再导出':(value.message||'底稿写回未完成')); return }
        meta.current={...m,baseMtime:value.baseMtime}; setNotice('裁决已写回底稿'); return
      }
      if(filename.endsWith('大事记表.doc')){
        const rows=chronicleRows(text)
        if(!rows.length||!caseId){ setNotice('大事记表导出失败'); return }
        const doc=await (async()=>{ const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/chronicle-export','POST',JSON.stringify({caseId,rows})); const value=JSON.parse(response.body); if(!response.ok||value.ok===false)throw new Error(value.message||'大事记表出稿未完成'); return value })()
        const name=m.title+'-大事记表.docx'
        await api('factboard/save',{threadId,runId:m.runId,name,text:doc.contentBase64,mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',encoding:'base64'})
        download(Uint8Array.from(atob(doc.contentBase64),c=>c.charCodeAt(0)),name); return
      }
      const name=filename.endsWith('事实经过.doc')?filename.slice(0,-'.doc'.length)+'.html':filename
      await api('factboard/save',{threadId,runId:m.runId,name,text,mime:filename.endsWith('事实经过.doc')?'text/html':mime})
      const data=await api('viz-run/artifact?encoding=base64&'+new URLSearchParams({threadId,runId:m.runId})+'&name='+encodeURIComponent(name))
      download(Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0)),name)
    }catch(e){ setNotice(e.message||'保存未完成') }
  }
  async function open(){
    const row=runs.find(v=>v.runId===selected)
    if(!row||!host.current)return
    lock(true);warn('');setNotice('')
    try{
      const query=new URLSearchParams({threadId,runId:row.runId})
      const html=await api('viz-run/artifact?encoding=base64&'+query+'&name='+encodeURIComponent(row.html))
      if(row.base)await api('viz-run/artifact?encoding=base64&'+query+'&name='+encodeURIComponent(row.base))
      meta.current={runId:row.runId,title:row.title,baseMtime:row.baseMtime}
      board.current?.destroy?.()
      board.current=mountFactBoard(host.current,{save})
      board.current.load(utf8(html.contentBase64))
    }catch(e){warn(e.message)}finally{lock(false)}
  }
  return h('section',{className:'jv-page'},
    h('h2',null,'案件看板'),
    h('p',{className:'jv-muted'},'还没有看板？在对话里让助手用「案件看板」整理材料。'),
    !threadId&&h('p',null,'请先选择已绑定工作区的对话。'),
    threadId&&h('div',{className:'jv-saved'},
      h('label',{className:'jv-field'},'运行',
        h('select',{value:selected,onChange:e=>setSelected(e.target.value),'aria-label':'案件看板运行'},
          h('option',{value:''},'选择一次运行'),
          runs.map(v=>h('option',{key:v.runId,value:v.runId},v.title+' · '+new Date(v.generated).toLocaleString())))),
      h('button',{type:'button',disabled:busy||!selected,onClick:open},busy?'正在打开…':'打开看板')),
    error&&h('p',{role:'alert',className:'jv-error'},error),
    notice&&h('p',{role:'status',className:'jv-notice'},notice),
    h('div',{ref:host,style:{height:'72vh',border:'1px solid var(--ds-border)',borderRadius:'8px'}}))
}

/* P13-W179 课件画布页签：按钮建 job（POST /api/juscite-viz/courseware/start）→ mountCourseware 挂到本页容器；
 * 保存/导出走 /command 白名单四命令（open/save/compose/export），DOCX 目标格式由服务端走现 docs 真正 DOCX
 * 通道（/write/export from-markdown）；产物经 /artifact（jobId+文件名白名单）取回；金额字段回填由
 * courseware-builder.js 用 calc 整数分（parseYuanToCents/centsToYuanString）换算，零浮点。 */
function CoursewareSection({threadId}){
  const [jobId,setJobId]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const host=useRef(null),ctrl=useRef(null)
  const ask=async(action,body)=>{
    const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-viz/courseware/'+action,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body))
    let value=null
    try{value=JSON.parse(response.body)}catch(e){}
    if(!response.ok)throw new Error((value&&(value.message||value.error))||'课件操作未完成')
    return value||{}
  }
  async function start(){
    setBusy(true);setError('');setNotice('')
    try{
      const value=await ask('start',{title:'未命名课件'})
      setJobId(value.jobId);setNotice('已建课件作业：'+value.jobId)
    }catch(e){setError(e.message||'建立课件作业未完成')}finally{setBusy(false)}
  }
  useEffect(()=>{
    if(!jobId||!host.current)return
    const job=jobId
    const api={
      open:()=>ask('command',{jobId:job,command:'open'}),
      save:async({base,deck})=>{
        const value=await ask('command',{jobId:job,command:'save',base,deck})
        if(value&&value.conflict)return value
        if(value&&value.ok===false)throw new Error(value.error||value.message||'保存失败')
        return value
      },
      compose:q=>ask('command',{jobId:job,command:'compose',...q}),
      export:q=>ask('command',{jobId:job,command:'export',...q}),
      download:name=>ask('artifact?'+new URLSearchParams({jobId:job,name})),
      cancel:()=>ask('status',{jobId:job,cancel:true}),
    }
    try{ctrl.current=mountCourseware(host.current,api)}catch(e){setError(e.message||'课件画布装载失败')}
    return ()=>{ctrl.current?.destroy?.();ctrl.current=null}
  },[jobId])
  return h('section',{className:'jv-page','data-courseware-section':'true'},
    h('h2',null,'课件画布'),
    h('p',{className:'jv-muted'},'原 V7 课件画布：拖卡/吸附/撤销/换页/自动保存；同页冲突三栏由您选择、异页自动合并；导出经本机白名单命令（PPTX/DOCX/CSV），DOCX 走现真正 DOCX 通道，CSV 仍标 CSV。'),
    !jobId&&h('div',{className:'jv-actions'},h('button',{type:'button',className:'jv-primary',disabled:busy,onClick:start},busy?'正在建立…':'新建课件作业')),
    error&&h('p',{role:'alert',className:'jv-error'},error),
    notice&&h('p',{role:'status',className:'jv-notice'},notice),
    h('div',{ref:host,style:{minHeight:'660px',border:'1px solid var(--ds-border)',borderRadius:'8px',overflow:'hidden'}}))
}

function AdvancedScripts({threadId}){
  const examples=[
    ['viz-legal-chart-master','图表','make.py',['@example:bar-filings.json','-o','图表']],
    ['viz-fact-chronology-master','事实时间线','build_page.py',['@example:lending.base.json','-o','事实.html']],
    ['viz-trial-confrontation-master','庭审矩阵','build_matrix.py',['@example:matrix-input.json','矩阵.xlsx']],
    ['viz-litigation-redraw','时间轴环境检查','doctor.py',['--for','timeline']],
    ['viz-chronicle-master','大事记','build_xlsx.py',['@material:渲染输入.json','母表.xlsx']],
    ['viz-legal-relation-master','关系图','make.py',['--help']],
    ['viz-litigation-redraw','诉讼图件','render.py',['--help']],
    ['viz-timeline-master','时间线','pipeline.py',['--help']],
    ['viz-legal-courseware-master','课件（当前未随包）','make.py',[]]]
  const [index,choose]=useState(0),[script,scriptName]=useState('make.py')
  const [args,edit]=useState(JSON.stringify(examples[0][3],null,2)),[seconds,limit]=useState(300)
  const [job,show]=useState(null),[busy,lock]=useState(false),[error,warn]=useState(''),[agreed,agree]=useState(false)
  const key='juscite-viz-last:'+threadId
  const query=runId=>new URLSearchParams({threadId,runId}).toString()
  async function run(fn){
    lock(true);warn('')
    try{await fn()}catch(error){warn(error.message)}finally{lock(false)}
  }
  useEffect(()=>{
    const runId=threadId&&localStorage.getItem(key)
    if(runId)show({runId,status:'running'})
  },[])
  useEffect(()=>{
    if(!job||job.status!=='running')return
    let stop=false,timer
    const poll=async()=>{
      try{
        const next=await api('viz-run/status?'+query(job.runId))
        if(!stop){show(next);if(next.status==='running')timer=setTimeout(poll,650)}
      }catch(error){if(!stop){warn(error.message);show({...job,status:'unknown'})}}
    }
    void poll()
    return ()=>{stop=true;clearTimeout(timer)}
  },[job?.runId,job?.status])
  async function start(){
    const result=await api('viz-run/start',{skill:examples[index][0],script:'scripts/'+script,args:JSON.parse(args),
      threadId,confirmed:agreed,timeoutSeconds:Number(seconds)})
    localStorage.setItem(key,result.runId)
    show({runId:result.runId,status:'running'});agree(false)
  }
  async function download(name){
    const data=await api('viz-run/artifact?encoding=base64&'+query(job.runId)+'&name='+encodeURIComponent(name))
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0))]))
    const link=document.createElement('a')
    link.href=url;link.download=name.split('/').at(-1);link.click()
    setTimeout(()=>URL.revokeObjectURL(url),2000)
  }
  const active=job?.status==='running'
  return h('details',{className:'jv-page'},h('summary',null,'高级脚本 · 本机可视化'),
    !threadId&&h('p',null,'请先选择已绑定工作区的对话。'),
    h('fieldset',{disabled:busy||active||!threadId,onChange:()=>agree(false)},
      h('label',null,'技能 ',h('select',{value:index,onChange:e=>{
        const n=Number(e.target.value);choose(n);scriptName(examples[n][2]);edit(JSON.stringify(examples[n][3],null,2))
      }},examples.map(([id,label],i)=>h('option',{key:id,value:i,disabled:id==='viz-legal-courseware-master'},label)))),
      h('label',null,' 脚本 scripts/',h('input',{value:script,readOnly:index===3,onChange:e=>scriptName(e.target.value)})),
      index===3?h('p',null,'只检测本机能力，不联网、不安装。可下载检查报告，含本机路径，请勿直接外发。'):h('p',null,'参数按 JSON 数组传递。@material: 后填本工作区内明确选定的相对路径，@example: 后填随包示例名。写出文件请用相对名。'),
      h('textarea',{value:args,readOnly:index===3,rows:5,style:{width:'100%'},'aria-label':'脚本参数',onChange:e=>edit(e.target.value)}),
      h('label',null,'超时（秒）',h('input',{type:'number',min:5,max:1800,value:seconds,onChange:e=>limit(e.target.value)}))),
    h('p',null,'输出目录为当前工作区的 viz-runs/任务编号。此操作没有操作系统级沙箱，程序可能访问其他目录。'),
    h('label',null,h('input',{type:'checkbox',checked:agreed,disabled:busy||active,onChange:e=>agree(e.target.checked)}),'我已核对脚本和材料，允许本次执行'),
    h('button',{disabled:!threadId||!agreed||busy||active,onClick:()=>run(start)},'运行选定脚本'),
    job&&h('section',null,h('p',{role:'status'},job.runId,' · ',job.status,' · 退出码 ',job.exitCode??'未知',' ',job.error),
      (active||job.status==='unknown')&&h('button',{disabled:busy,onClick:()=>run(async()=>show(await api('viz-run/cancel',{threadId,runId:job.runId})))},'取消任务'),
      job.status==='unknown'&&h('button',{onClick:()=>show({...job,status:'running'})},'重新查询'),
      job.script==='scripts/doctor.py'&&job.status==='done'
        ?h('section',{'aria-label':'时间轴诊断报告'},h('h3',null,'时间轴诊断报告'),
          h('ul',{style:{overflowWrap:'anywhere'}},job.stdoutTail.trim().split(/\r?\n/).map((line,i)=>h('li',{key:i},line))),
          job.stderrTail&&h('pre',null,job.stderrTail))
        :h('pre',{style:{maxHeight:230,overflow:'auto'}},job.stdoutTail,job.stderrTail),
      job.truncated&&'仅显示尾部日志。',job.scanLimited&&'扫描受限，可能尚有其他文件。',
      job.files?.length>0&&h('p',null,job.status==='done'?'下载前请核对。':'任务未成功，以下文件可能不完整。'),
      job.files?.map(name=>h('button',{key:name,onClick:()=>run(()=>download(name))},'下载 '+name))),
    error&&h('p',{role:'alert'},error))
}
