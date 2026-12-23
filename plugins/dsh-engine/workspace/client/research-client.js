/* 法规深研页（P05-W16 / A0307 界面 + A0907 四开关 + A0309 缺口呈现 + A0909 流式修正）。
 * 来源登记：Research useLegalResearch.ts 的界面逻辑（240ms 渲染合并、start/stop、
 * 逐点缺口展示）按施工单移植为本文件 registerResearchPage（video-client.js 同款
 * 注册手法）；Research 仓库无许可文件（未授予复制权），此为按施工单的受控移植，
 * 不得标 MIT 或其他宽许可。
 * 补三处：四开关独立复选与法域选择（A0907）、strict/普通模式选择、逐点缺口与
 * partial 保正文不报 done（A0309）；A0909 replace 处理就绪——P04 的 A1229 未就位
 * 时只按普通增量流运行，不假造 replace。
 * P02-W16（A0906/M017）追加：useImprovePrompt(surface)（同 P /improve-prompt；
 * loading/nochange/error 三态；迟到响应只进预览不覆盖正文；changed=false/失败/
 * 取消都保原值）、researchJobClient（作业启动/状态/取消与 reportDocId 展示，
 * partial 不报 done）。服务端同 P 公开 /improve-prompt 叶子见 workspace/index.js。 */
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef, useCallback } = React
  /* P02-W16（A0906）：应用决策纯函数与探针共用（improve-shared.js），hook 只做状态管理。 */
  const { improveApplyDecision } = require('./improve-shared.js')
  const prefix = '/v1/dsh/plugin-api/api/juscite-workspace/research/'
  const statusLabels = {
    running: '研究进行中', succeeded: '已完成核验', partial: '部分完成（有未核缺口）',
    draft: '草稿（未完成核验）', failed: '失败', cancelled: '已停止', stopping: '正在停止',
  }
  const readinessTitles = {
    not_installed: '未安装案例 MCP', disabled: '案例 MCP 已停用', missing_key: '案例 MCP 未配置凭据',
    case_service_disabled: '未启用案例检索服务', health_unavailable: '暂时无法确认连接状态',
    needs_auth: '凭据无效或已过期（401）', connection_failed: '连接失败', connecting: '连接中',
    readiness_unavailable: '就绪门暂不可达', no_results: '已连接但本轮无结果',
  }
  async function researchApi(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(prefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error?.message || (typeof value.error==='string'&&value.error) || (value.code === 'record_changed' ? '研究记录已被另一窗口更新（record_changed），请刷新后合并两稿。' : '法规深研操作未完成'))
    return value
  }
  const css = `.juscite-research{max-width:1200px;margin:auto;padding:24px;color:var(--ds-text);font:inherit}.juscite-research h1{font-size:24px;margin:6px 0}.juscite-research h2{font-size:16px;margin:10px 0}.juscite-research p,.juscite-research li{font-size:13px;line-height:1.7}.juscite-research button,.juscite-research input,.juscite-research select,.juscite-research textarea{font:inherit;font-size:13px;background:var(--ds-surface-card);color:inherit;border:1px solid var(--ds-border);border-radius:5px;padding:8px 11px}.juscite-research button{cursor:pointer}.juscite-research button:disabled{opacity:.45;cursor:default}.juscite-research label{display:flex;flex-direction:column;gap:6px;font-size:12px}.juscite-research .jr-check{flex-direction:row;align-items:center;gap:8px}.juscite-research .jr-check input{width:15px;height:15px}.juscite-research .jr-panel{padding:18px;border:1px solid var(--ds-border);border-radius:7px;margin:14px 0}.juscite-research .jr-scope{display:flex;gap:18px;flex-wrap:wrap;align-items:center;margin:10px 0}.juscite-research .jr-error{color:var(--ds-danger)}.juscite-research .jr-muted{color:var(--ds-text-muted)}.juscite-research pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;background:var(--ds-surface-subtle);padding:12px;border-radius:6px;max-height:420px;overflow:auto}.juscite-research .jr-gaps{padding-left:18px}.juscite-research .jr-gaps li{margin:4px 0}.juscite-research :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}`
  export function subscribeDraft(bridge,stream,update) {
    let sinceSeq=stream.seq??0,text=stream.seq?stream.text||'':'',itemId=stream.itemId
    let streamId,timer,closed=false
    const open=()=>{
      streamId=crypto.randomUUID()
      const id=streamId
      bridge.startSse(stream.threadId,sinceSeq,id).catch(()=>retry({streamId:id}))
    }
    const retry=event=>{
      if(closed||event.streamId!==streamId)return
      void bridge.stopSse(streamId)
      streamId=null
      timer=setTimeout(open,750)
    }
    const off=bridge.onSseEvent(event=>{
      if(closed||!streamId||event.streamId!==streamId)return
      for(const e of Array.isArray(event.data)?event.data:[event.data]){
        if(!e||!Number.isSafeInteger(e.seq)||e.seq<=sinceSeq||e.turnId!==stream.turnId||e.threadId&&e.threadId!==stream.threadId)continue
        sinceSeq=e.seq
        const item=e.item??e.data?.item
        if(e.kind!=='assistant_text_delta'||typeof item?.text!=='string')continue
        const nextId=item.id??e.itemId
        if(itemId!==nextId)text=''
        itemId=nextId
        text+=item.text
        update({text,seq:sinceSeq,itemId})
      }
    })
    const end=bridge.onSseEnd(retry),error=bridge.onSseError(retry)
    open()
    return ()=>{closed=true;clearTimeout(timer);off();end();error();if(streamId)void bridge.stopSse(streamId)}
  }

  export function ProvisionalStream({stream}){
    const [live,setLive]=useState(stream)
    useEffect(()=>{
      if(stream.status==='provisional'&&stream.threadId&&stream.turnId&&window.dsGui?.startSse)return subscribeDraft(window.dsGui,stream,setLive)
    },[stream.threadId,stream.turnId,stream.status])
    const draft=stream.status==='provisional'&&live.seq>(stream.seq??0)?live.text:stream.text||live.text
    if(stream.status==='validated')return h('p',{role:'status'},'已通过原文核验 · 法律适用待核')
    return h('aside',{'data-stream':stream.status,style:{borderLeft:'3px solid #bf832d',paddingLeft:12}},
      h('strong',null,stream.status==='provisional'?'流式草稿 · 未核验':'已撤回发布 · '+(stream.reason||'引文未通过')),
      stream.status==='provisional'?h('pre',{style:{whiteSpace:'pre-wrap'}},draft):h('textarea',{'aria-label':'可编辑的撤回草稿',rows:6,defaultValue:draft,style:{width:'100%'}}))
  }

  export function LawReviewPanel({run,setRun,setError}){
    const [docs,setDocs]=useState([]),[ids,setIds]=useState([])
    const review=run.review
    async function start(documentIds){
      try{
        const {run:next}=await researchApi('run',{mode:'multi-expert',runId:run.id,documentIds})
        if(next.available)setDocs(next.available)
        else setRun(next)
      }catch(error){setError(error.message)}
    }
    if(!run.caseId||!run.rrId||run.scope?.caseMaterials===false)return null
    return h('section',null,h('h3',null,'多专家审阅'),
      h('p',null,'受限模式 · 尚未启用严格跨案记忆隔离，敏感材料请勿启动。规则启发待核，候选待人工采纳。'),
      h('button',{disabled:review?.status==='running',onClick:()=>start([])},'选择本案材料'),
      docs.map(d=>h('label',{key:d.id},h('input',{type:'checkbox',checked:ids.includes(d.id),onChange:e=>setIds(e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id))}),d.title+' v'+d.revision)),
      !!ids.length&&h('button',{disabled:review?.status==='running',onClick:()=>start(ids)},'启动多阶段审阅 / 重试未完成节点'),
      review&&h('div',null,h('p',null,review.status+' '+(review.error||'')),
        Object.entries(review.steps).map(([key,s])=>h('details',{key},h('summary',null,key+' · '+s.status+' '+(s.error||'')),
          h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(s.output,null,2)))),
        h('h4',null,'审阅附录 · 冻结原页'),
        review.contexts.map((p,i)=>h('details',{key:i},h('summary',null,'资料'+(i+1)+' · '+p.name+' v'+p.revision+' 第'+p.page_no+'页'),h('pre',{style:{whiteSpace:'pre-wrap'}},p.quote)))))
  }

  /* ── P05-W17（A0306/A0402）：交付卡片分页区（数据来自 research-run 返回的 jobId 分页；
   * 只展示已存/截断/缺正文/未核效力标记，不把介绍数当全库、不重复传全量正文）── */
  export function researchDeliverySummary(run) {
    const card = run?.deliveryCard ?? run?.factSearch?.card ?? run?.card ?? null
    const jobId = card?.jobId ?? run?.jobId ?? null
    if (!card && !jobId) return null
    const ids = Array.isArray(card?.ids) ? card.ids : []
    const stored = Number.isFinite(Number(card?.stored)) ? Number(card.stored) : (Number.isFinite(Number(card?.total)) ? Number(card.total) : ids.length)
    const candidates = Number.isFinite(Number(card?.candidates)) ? Number(card.candidates) : null
    const topN = Number.isFinite(Number(card?.topN)) ? Number(card.topN) : (Array.isArray(card?.topNIds) ? card.topNIds.length : null)
    const missing = Array.isArray(card?.missing) ? card.missing : []
    const bodyMissing = Array.isArray(card?.bodyMissing) ? card.bodyMissing : []
    const unverifiedEffectivity = Array.isArray(card?.unverifiedEffectivity) ? card.unverifiedEffectivity : []
    const pageSize = Number.isFinite(Number(card?.pageSize)) && Number(card.pageSize) >= 1 ? Number(card.pageSize) : Math.max(1, ids.length)
    const pages = Array.isArray(card?.pages) && card.pages.length
      ? card.pages.map((page, index) => ({ page: Number(page.page ?? index + 1), ids: Array.isArray(page.ids) ? page.ids : ids.slice(index * pageSize, (index + 1) * pageSize) }))
      : ids.length ? Array.from({ length: Math.ceil(ids.length / pageSize) }, (_, index) => ({ page: index + 1, ids: ids.slice(index * pageSize, (index + 1) * pageSize) })) : []
    return {
      jobId, stored, candidates, topN, missing, bodyMissing, unverifiedEffectivity,
      truncated: card?.truncated === true, pageSize, pages,
      text: '交付卡片：已存 ' + stored + ' 条' + (candidates !== null ? '（候选 ' + candidates + ' 条）' : '')
        + (topN !== null ? ' · 正文介绍 ' + topN + ' 条' : '') + (card?.truncated === true ? ' · 已截断' : ' · 未截断')
        + ' · 缺正文 ' + bodyMissing.length + ' · 未核效力 ' + unverifiedEffectivity.length
        + ' · 分页 ' + pages.length + ' 页（jobId ' + (jobId ?? '无') + '）',
    }
  }
  export function DeliveryCardPanel({ run }) {
    const summary = researchDeliverySummary(run)
    const [pageIndex, setPageIndex] = useState(0)
    if (!summary) return null
    const page = summary.pages[Math.min(pageIndex, Math.max(0, summary.pages.length - 1))] ?? { page: 1, ids: [] }
    const bad = new Set([...summary.bodyMissing, ...summary.unverifiedEffectivity])
    return h('section', { className: 'jr-panel', 'data-delivery-card': '', 'data-job-id': summary.jobId ?? '' },
      h('h2', null, '交付卡片（按 jobId 分页）'),
      h('p', { role: 'status' }, summary.text),
      summary.pages.length > 1 && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        summary.pages.map((row, index) => h('button', {
          type: 'button', key: row.page, 'data-card-page': row.page,
          disabled: index === Math.min(pageIndex, summary.pages.length - 1),
          onClick: () => setPageIndex(index),
        }, '第 ' + row.page + ' 页（' + row.ids.length + ' 条）'))),
      h('p', { className: 'jr-muted' }, '第 ' + page.page + ' 页 · 本页 ' + page.ids.length + ' 条 · 缺正文 ' + summary.bodyMissing.length + ' 条 · 未核效力 ' + summary.unverifiedEffectivity.length + ' 条'),
      h('ul', { className: 'jr-gaps' }, page.ids.map((id) => h('li', { key: id, 'data-card-id': id },
        id,
        summary.missing.includes(id) && h('strong', null, ' · missing（未落库）'),
        summary.bodyMissing.includes(id) && h('span', null, ' · 缺正文'),
        summary.unverifiedEffectivity.includes(id) && h('span', null, ' · 未核效力'),
        !bad.has(id) && h('span', null, ' · 已存')))))
  }

  function ResearchPage(props = {}) {
    const [caseId, setCaseId] = useState(props?.caseId || props?.navigationTarget?.caseId || '')
    const [request, setRequest] = useState('')
    const [materials,setMaterials]=useState([])
    const [picked,setPicked]=useState([])
    const [route,setRoute]=useState('自动')
    const [follow,setFollow]=useState(false)
    const [offline,setOffline]=useState(false)
    const [useThread,setUseThread]=useState(false)
    const [location,setLocation]=useState(null)
    const materialThreadId=useThread?props.activeThreadId:undefined
    useEffect(()=>{setPicked([]);setMaterials([]);setFollow(false);setRun(null);setLocation(null);setEvents([])},[caseId,materialThreadId])
    async function locate(index){
      setBusy(true);setError('');setLocation(null)
      try{
        const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace/documents/locate','POST',JSON.stringify({caseId,runId:run.id,index}))
        if(!response.ok)throw new Error('原件无法访问，请核对授权和案件。旧稿保留。')
        setLocation(JSON.parse(response.body))
      }catch(error){setError(error.message)}finally{setBusy(false)}
    }
    async function listMaterials(){
      setBusy(true);setError('')
      try{
        const {run:list}=await researchApi('run',{mode:'material-question',caseId,scope,materialThreadId,listOnly:true})
        setMaterials(list.available);setPicked([]);setFollow(false)
        setNotice(list.possiblyLimited?'仅列出最近 200 份，请确认所选范围。':'请选择本轮材料。')
      }catch(e){setError(e.message)}finally{setBusy(false)}
    }
    const [mode, setMode] = useState('normal')
    const [scope, setScope] = useState({ caseMaterials: true, localKnowledge: true, web: false, jurisdiction: '' })
    const [fallbackModelId, setFallbackModelId] = useState('')
    const [run, setRun] = useState(null)
    const [events, setEvents] = useState([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const pendingIntent = props.pendingIntent
    useEffect(() => {
      if (!pendingIntent) return
      props.runApplicationIntent?.(pendingIntent, () => {
        const { id, kind, payload } = pendingIntent
        try {
          if (kind !== 'assistantAsk') throw new Error('法规深研页不支持此动作')
          if (typeof payload.question !== 'string' || !payload.question.trim()) throw new Error('缺少待研究问题')
          if (typeof payload.caseId === 'string') setCaseId(payload.caseId)
          const context = typeof payload.selection === 'string' ? '\n选区：' + payload.selection : ''
          const reference = typeof payload.sourceRef === 'string' ? '\n来源：' + payload.sourceRef : ''
          setRequest(previous => [previous, payload.question + context + reference].filter(Boolean).join('\n'))
          setNotice('已填入研究草稿。请确认后开始。')
        } catch (error) { setError(error.message) }
        finally { props.ackApplicationIntent?.(id) }
      })
    }, [pendingIntent])
    // A0909：replace 处理就绪。P04 的 A1229 provisional/refined/quality SSE 未
    // 就位时服务端只走普通增量轮询（不假造 replace）；收到 replace 帧时：替换
    // 同一草稿缓冲而非 append、sources 按同 revision 整体替换、旧 revision
    // 迟到帧丢弃。draftRef 保存当前草稿 revision。
    const draftRef = useRef({ revision: 0, text: '', sources: [] })
    const pendingRef = useRef(null)
    const flushTimer = useRef(null)
    const scheduleFlush = useCallback((apply) => {
      // Research useLegalResearch.ts 的 240ms 渲染合并：高频状态更新 240ms 合帧。
      pendingRef.current = apply
      if (flushTimer.current) return
      flushTimer.current = setTimeout(() => {
        flushTimer.current = null
        const apply2 = pendingRef.current
        pendingRef.current = null
        if (apply2) apply2()
      }, 240)
    }, [])
    useEffect(() => () => { if (flushTimer.current) clearTimeout(flushTimer.current) }, [])
    const handleReplaceFrame = useCallback((frame) => {
      const revision = Number(frame.revision ?? 0)
      if (revision && revision < draftRef.current.revision) return // 旧 revision 迟到帧丢弃
      draftRef.current = { revision, text: String(frame.text ?? ''), sources: Array.isArray(frame.sources) ? frame.sources : [] }
      scheduleFlush(() => setRun((previous) => ({ ...(previous ?? {}), partialReport: draftRef.current.text, sources: draftRef.current.sources })))
    }, [scheduleFlush])
    const poll = useCallback(async (runId) => {
      try {
        const value = await researchApi('run?id=' + encodeURIComponent(runId))
        const next = value.run ?? {}
        // A0909 尾帧断：只有真实终态（收到已完成/已保存的 run.status）才终态展示。
        if (next.replacedFrame) handleReplaceFrame(next.replacedFrame)
        scheduleFlush(() => setRun(current=>current?.id===runId&&!(current.mode==='material-question'&&
          (current.status!=='running'||(current.stream?.seq??0)>(next.stream?.seq??0)))?next:current))
        return next
      } catch (failure) { setError(failure.message); return null }
    }, [handleReplaceFrame, scheduleFlush])
    useEffect(() => {
      if (!run?.id || run.review?.status!=='running'&&!['running', 'stopping'].includes(run.status)) return
      let live = true
      const timer = setInterval(async () => { const next = await poll(run.id); if (live && next && next.review?.status!=='running'&&!['running', 'stopping'].includes(next.status)) clearInterval(timer) }, 1500)
      return () => { live = false; clearInterval(timer) }
    }, [run?.id, run?.status, run?.review?.status, poll])
    const loadEvents = useCallback(async (runId) => {
      try {
        let offset = 0
        const collected = []
        for (; ;) {
          const page = await researchApi('event?runId=' + encodeURIComponent(runId) + '&offset=' + offset + '&limit=50')
          collected.push(...(page.items ?? []))
          if (page.next_offset === null || page.next_offset === undefined) break
          offset = page.next_offset
        }
        setEvents(collected)
      } catch (failure) { setError(failure.message) }
    }, [])
    useEffect(() => { if (run?.id && run.rrId) void loadEvents(run.id) }, [run?.id, run?.rrId, loadEvents])
    async function start(choiceId) {
      setLocation(null)
      setBusy(true); setError(''); setNotice('')
      try {
        draftRef.current = { revision: 0, text: '', sources: [] }
        const value = await researchApi('run', { caseId, request, mode, scope,
          ...(picked.length&&mode!=='strict'?{documentIds:picked,materialThreadId}:{}),
          ...(mode==='material-question'?{route,choiceId,use_llm:!offline,previousRunId:follow||choiceId?run?.id:undefined}:{}), fallbackModelId: fallbackModelId.trim() || undefined })
        setRun(value.run)
        setFollow(value.run.kind==='clarification')
        if(mode==='material-question'){setNotice(value.run.kind||value.run.notice?'':'已开始材料问答，回答与引用均需律师复核。');return}
        setNotice('研究已发起（runId ' + value.run.id + '）。工具结果完整落在同一研究记录，可分页回看。')
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    async function stop() {
      if (!run?.id) return
      setBusy(true); setError('')
      try { await researchApi('stop', { runId: run.id }); setNotice('已请求停止：后台回合会被真实终结（不是只断开事件流）。'); await poll(run.id) }
      catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    async function resume() {
      if (!run?.id) return
      setBusy(true); setError('')
      try { const value = await researchApi('run', { resumeRunId: run.id }); setRun(value.run); setNotice('已按同一研究记录续做，不重复已完成查询。') }
      catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    const readiness = run?.caseReadiness
    const gaps = run?.quality?.gaps ?? []
    const running = run?.review?.status==='running'||['running', 'stopping'].includes(run?.status ?? '')
    // P02-W16（A0906）：研究问题区改写（chat surface；预览/应用不覆盖在改正文）。
    const improve = useImprovePrompt('chat')
    const applyImprove = () => {
      const value = improve.improveResult
      if (!value) return
      const decision = improveApplyDecision(value, request)
      if (decision.mode !== 'apply') return // 迟到/nochange：只供预览或保原值，不覆盖正文
      setRequest(value.improved)
      setNotice('已应用改写后的研究问题（原值保留在改写结果里可对照）。')
    }
    return h('main', { className: 'juscite-research', 'aria-label': '法规深研' },
      h('header', null, h('h1', null, '法规深研'), h('p', { className: 'jr-muted' }, '在真实模型回合上检索、精读、审稿；过程与来源完整落在同一研究记录，可分页回看。判例能力以就绪门真实结果为准，未检索到不补造案号。')),
      error && h('p', { role: 'alert', className: 'jr-error' }, error),
      notice && h('p', { role: 'status' }, notice),
      h('section', { className: 'jr-panel' },
        h('h2', null, '发起研究'),
        h('div', { style: { display: 'grid', gap: 10, maxWidth: 760 } },
          h('label', null, '案件 id（可选）', h('input', { value: caseId, onChange: (event) => {setCaseId(event.target.value);setMaterials([]);setPicked([]);setFollow(false)}, disabled: busy||running, 'aria-label': '案件 id' })),
          mode!=='strict'&&h('fieldset',{disabled:running||busy},
            h('legend',null,mode==='material-question'?'材料问答 · 仅所选材料可作为证据':'普通研究 · 未勾选时按下方案卷开关授权，勾选后限所选片段'),
            props.activeThreadId&&h('label',{className:'jr-check'},h('input',{type:'checkbox',checked:useThread,
              onChange:e=>setUseThread(e.target.checked)}),'限当前会话已选附件（含案卷文件、PDF 与文书）'),
            mode==='material-question'&&h('label',{className:'jr-check'},h('input',{type:'checkbox',checked:offline,
              onChange:e=>setOffline(e.target.checked)}),'离线规则摘要，不调用模型'),
            h('button',{type:'button',disabled:!caseId||!scope.caseMaterials,onClick:listMaterials},'读取本案文档列表'),
            mode==='material-question'&&h('label',null,'问题路由',h('select',{value:route,onChange:e=>setRoute(e.target.value)},
              ['自动','目录统计','事实检索','多文档对比','知识库+卷宗'].map(v=>h('option',{key:v},v)))),
            materials.map(d=>h('label',{key:d.id,className:'jr-check'},h('input',{type:'checkbox',checked:picked.includes(d.id),
              onChange:e=>{setFollow(false);setPicked(e.target.checked?[...picked,d.id]:picked.filter(id=>id!==d.id))}}),d.title+' v'+d.revision)),
            mode==='material-question'&&(run?.envelope?.decision||['clarification','rule_digest'].includes(run?.kind))&&run.caseId===caseId&&JSON.stringify(run.documentIds)===JSON.stringify(picked)&&
              h('label',{className:'jr-check'},h('input',{type:'checkbox',checked:follow,onChange:e=>setFollow(e.target.checked)}),'接上轮追问，重新检索最新版本')),
          h('label', null, '研究问题', h('textarea', { value: request, rows: 3, onChange: (event) => setRequest(event.target.value), disabled: running, 'aria-label': '研究问题' }),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('button', { type: 'button', 'aria-label': '改写研究问题', disabled: busy || running || request.trim() === '' || improve.improveState === 'loading', onClick: () => void improve.improve(request) }, improve.improveState === 'loading' ? '改写中…' : '改写提示（只改指令组织）'),
              improve.improveState === 'loading' && h('button', { type: 'button', onClick: () => void improve.cancelImprove() }, '取消改写'),
              improve.improveState === 'preview' && improve.improveResult && h('button', { type: 'button', onClick: applyImprove }, '应用改写'),
              improve.improveState === 'nochange' && h('span', { className: 'jr-muted' }, '原提示已足够清晰，未改（保原值）。'))),
          improve.improveError && h('p', { role: 'alert', className: 'jr-error' }, '提示改写：' + improve.improveError),
          improve.improveState === 'preview' && improve.improveResult && h('div', { className: 'jr-panel', 'data-improve-preview': '' },
            h('h2', null, '改写预览（不自动覆盖正文）'),
            h('pre', null, improve.improveResult.improved),
            request !== improve.improveResult.original && h('p', { className: 'jr-muted' }, '原提示在你改写期间又有修改：此结果只作预览，不覆盖正文；需要时重新点改写。')),
          h('div', { className: 'jr-scope' },
            h('label', null, '研究模式', h('select', { value: mode, onChange: (event) => setMode(event.target.value), disabled: running, 'aria-label': '研究模式' },
              h('option',{value:'material-question'},'材料问答（所选案卷）'),
              h('option', { value: 'normal' }, '普通（单代理自主）'),
              h('option', { value: 'strict' }, '严格核验（多阶段，较慢）'))),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.caseMaterials, disabled: running, onChange: (event) => setScope((s) => ({ ...s, caseMaterials: event.target.checked })) }), '读本案材料'),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.localKnowledge, disabled: running, onChange: (event) => setScope((s) => ({ ...s, localKnowledge: event.target.checked })) }), '查本地法库'),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.web, disabled: running, onChange: (event) => setScope((s) => ({ ...s, web: event.target.checked })) }), '允许外网来源（按当次实际执行记录）'),
            h('label', null, '法域过滤（可空）', h('input', { value: scope.jurisdiction, onChange: (event) => setScope((s) => ({ ...s, jurisdiction: event.target.value })), disabled: running, placeholder: '如：福建', 'aria-label': '法域过滤' })),
            h('label', null, 'fallback 模型（可选，A0903）', h('input', { value: fallbackModelId, onChange: (event) => setFallbackModelId(event.target.value), disabled: running, placeholder: 'served catalog 内 id', 'aria-label': 'fallback 模型' }))),
          h('div', { style: { display: 'flex', gap: 10 } },
            h('button', { type: 'button', onClick: ()=>start(), disabled: busy || running || request.trim() === '' || mode==='material-question'&&!picked.length }, running ? '研究进行中…' : '发起研究'),
            run?.id && running && h('button', { type: 'button', onClick: stop, disabled: busy }, '停止（真实终结后台回合）'),
            run?.mode!=='material-question'&&run?.id && !running && ['failed', 'cancelled'].includes(run.status) && h('button', { type: 'button', onClick: resume, disabled: busy }, '按同一记录续做')))),
      run && h('section', { className: 'jr-panel', 'data-research-run': '' },
        h('h2', null, '当前任务'),
        h('p', { role: 'status' }, '状态：' + (run.mode==='material-question'&&run.status==='succeeded'?'已交付 · 待律师复核':statusLabels[run.status] ?? run.status) + ' · runId ' + run.id + (run.rrId ? ' · 记录 ' + run.rrId : '')),
        run.manifest&&h('section',null,h('h3',null,'本次授权与片段覆盖 · '+run.caseId),
          run.manifest.map(row=>h('details',{key:row.documentId},h('summary',null,row.filename+' v'+row.revision+' · 文本 '+row.covered+'/'+row.totalChars+' 字 · 未读 '+row.remaining+' 字 · '+row.imageStatus),
            h('p',null,'共 '+row.totalPages+' 页，空白或需识别页 '+(row.missingPages.join('、')||'无')),
            row.ranges.map(r=>h('p',{key:r.page+'-'+r.span[0]},'第 '+r.page+' 页 · '+r.span.join('–'))))),
          run.excerpts?.map((c,i)=>h('button',{type:'button',key:i,disabled:busy||running||caseId!==run.caseId,onClick:()=>locate(i)},
            '回原页 · '+c.name+' 第'+c.page_no+'页')),
          location&&h('div',{role:'status'},location.gap||h('div',null,
            h('strong',null,(location.state==='reanchored'?'重新定位 · ':'当前版本 · ')+location.filename+' v'+location.revision+' 第'+location.page+'页'),
            h('pre',{style:{maxHeight:360,overflow:'auto',whiteSpace:'pre-wrap'}},
              [...location.text].slice(0,location.span[0]).join(''),h('mark',null,[...location.text].slice(...location.span).join('')),
              [...location.text].slice(location.span[1]).join(''))))),
        run.mode==='material-question'&&h('article',null,
          h('h3',null,run.plan.mode+' · '+run.request),
          h('p',null,run.notice||run.error||(run.kind==='rule_digest'?'规则检索摘要，模型未调用，需回原页':'仅核对引用格式、范围与来源，语义和金额未核验。')),
          run.kind==='insufficient_evidence'&&h('strong',{role:'status'},'资料不足 · 未形成结论'),
          run.kind==='clarification'&&run.options.map((d,i)=>h('button',{type:'button',key:d.id,
            disabled:busy||running||mode!=='material-question'||JSON.stringify(run.documentIds)!==JSON.stringify(picked),
            onClick:()=>start(d.id)},(i+1)+' · '+d.title+' v'+d.revision+' · '+d.id.slice(-6))),
          run.kind==='rule_digest'&&h('div',null,
            h('a',{download:'规则摘要.md',href:'data:text/markdown;charset=utf-8,'+encodeURIComponent(run.markdown)},'下载 Markdown 草稿'),
            h('pre',{style:{whiteSpace:'pre-wrap'}},run.markdown)),
          run.lawCandidates&&h('p',null,'法库目录候选（未核条文）：'+(run.lawCandidates.map(l=>l.title).join('、')||'无匹配')),
          run.envelope?.decision&&h('div',null,
            h('strong',null,({supported:'有材料支持（待核）',unrelated:'无关',insufficient:'资料不足'})[run.envelope.decision]),
            h('p',null,run.envelope.reason+' · 严格输出 '+run.envelope.strict),
            h('pre',null,run.envelope.answer),
            run.envelope.contexts.map((c,i)=>h('details',{key:i},h('summary',null,'资料'+(i+1)+' · '+c.name+' v'+c.revision+' 第'+c.page_no+'页 '+c.span.join('–')),h('pre',null,c.quote))),
            h('pre',null,run.envelope.collaboration.appendix))),
        run.stream&&!(run.mode==='material-question'&&run.envelope?.decision)&&h(props.ProvisionalStream||ProvisionalStream,{key:run.stream.turnId,stream:run.stream}),
        run.mode!=='material-question'&&!['running','stopping'].includes(run.status)&&h(props.LawReviewPanel||LawReviewPanel,{key:run.id,run,setRun,setError}),
        run.mode==='normal'&&!running&&run.caseId===caseId.trim()&&h(require('../../legal/client/delivery.tsx').DeliveryPanel,{key:run.id+run.status,runId:run.id,caseId:run.caseId}),
        run.reportDocId && h('p', null, '报告已写入文书：' + run.reportDocId),
        h(DeliveryCardPanel, { run }),
        run.scope && h('p', { className: 'jr-muted' }, '本次范围（已冻结）：'
          + ['caseMaterials: ' + (run.scope.caseMaterials ? '开' : '关'), 'localKnowledge: ' + (run.scope.localKnowledge ? '开' : '关'), 'web: ' + (run.scope.web ? '开' : '关'),
            'jurisdiction: ' + (run.scope.jurisdiction || '（未设）') + (run.scope.jurisdictionStatus === 'unavailable' ? '（法域库不可用：unavailable，不冒充）' : '')].join(' · ')),
        readiness && h('div', null,
          h('p', null, '案例检索就绪门：' + (readiness.ready ? '可用' : (readinessTitles[readiness.issue] ?? readiness.issue ?? '不可用'))),
          ...(readiness.providers ?? []).map((provider, index) => h('p', { key: index, className: 'jr-muted' }, provider.name + '：' + provider.status)),
          !readiness.ready && h('p', { className: 'jr-muted' }, '未执行不宣称真实类案已检索；模型不得凭记忆生成案号。')),
        gaps.length > 0 && h('div', null, h('h2', null, '未核缺口（逐条）'), h('ul', { className: 'jr-gaps' }, gaps.map((gap, index) => h('li', { key: index }, gap)))),
        run.status === 'partial' && h('p', { className: 'jr-muted' }, '部分完成：正文保留可阅读/导出，但核验未完成——不标 done。'),
        run.partialReport && h('div', null, h('h2', null, '当前草稿正文'), h('pre', null, run.partialReport)),
        run.quality?.coverage && h('p', { className: 'jr-muted' }, '覆盖口径：实读来源 ' + (run.quality.coverage.evidence ?? 0) + ' · 检索词 ' + (run.quality.coverage.queries ?? 0) + ' · 报告引用 ' + (run.quality.coverage.citedEvidence ?? 0))),
      events.length > 0 && h('section', { className: 'jr-panel' }, h('h2', null, '研究记录事件（完整留痕，分页回看）'),
        h('ul', { className: 'jr-gaps' }, events.map((event) => h('li', { key: event.id }, event.at + ' · ' + event.tool + (event.raw ? '' : '') + '｜参数：' + safeJson(event.input) + '｜完整结果 ' + (event.raw ? event.raw.length + ' 字符（raw 全 JSON 留存）' : '见记录'))))))
  }
  const safeJson = (value) => { try { return JSON.stringify(value) } catch { return String(value) } }
  /* ── P02-W16（A0906）：提示改写与作业客户端 ── */
  const improveApi = (body) => {
    const response = (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/improve-prompt', 'POST', JSON.stringify(body))
    return response.then((value) => {
      const payload = JSON.parse(value.body)
      if (!value.ok || payload.ok === false) throw new Error(payload.message || '提示改写未完成')
      return payload
    })
  }
  /**
   * A0906 useImprovePrompt(surface)：改写 hook。loading/preview/nochange/error 四态
   * 对外（预览=changed:true 可用成品文本）；hook 永不自动写回正文——应用永远由
   * 页面显式拷贝 result.improved，且只在当前正文仍等于 result.original 时允许；
   * 迟到响应（已有更新的改写在途）直接丢弃只记提示，不覆盖任何东西；
   * changed=false/nochange/失败/取消都保原值（improved=original）。
   */
  function useImprovePrompt(surface) {
    const [improveState, setImproveState] = useState('idle')
    const [improveResult, setImproveResult] = useState(null)
    const [improveError, setImproveError] = useState('')
    const inflightSeq = useRef(0)
    const inflightRequest = useRef('')
    const improve = useCallback(async (prompt) => {
      const snapshot = String(prompt ?? '')
      if (snapshot.trim() === '') { setImproveError('先填提示再改写'); setImproveState('error'); return null }
      const seq = ++inflightSeq.current
      const requestId = 'improve-' + seq + '-' + Date.now()
      inflightRequest.current = requestId // 取消按 requestId 真实终结（服务端同模块登记）
      setImproveState('loading'); setImproveError(''); setImproveResult(null)
      try {
        const value = await improveApi({ surface, prompt: snapshot, requestId })
        inflightRequest.current = ''
        if (seq !== inflightSeq.current) return null // 迟到响应：已有更新调用，丢弃不进预览
        setImproveResult(value)
        setImproveState(value.changed ? 'preview' : 'nochange')
        return value
      } catch (failure) {
        inflightRequest.current = ''
        if (seq !== inflightSeq.current) return null
        setImproveError(failure.message); setImproveState('error')
        return null
      }
    }, [surface])
    const cancelImprove = useCallback(async () => {
      const requestId = inflightRequest.current
      if (!requestId) return
      inflightSeq.current += 1 // 使在途响应变迟到（丢弃）
      inflightRequest.current = ''
      setImproveState('idle'); setImproveResult(null)
      try { await improveApi({ cancelRequestId: requestId }) } catch { /* 取消失败不改变原值 */ }
    }, [])
    return { improveState, improveResult, improveError, improve, cancelImprove }
  }
  /** A0906/M017 researchJobClient：作业启动/状态/取消的薄客户端。
   * done 只在真实终态 succeeded 才为 true——partial 保正文但不报 done（A0309 同口径）。 */
  const normalizeResearchJob = (run = {}) => ({
    id: run.id ?? '', status: run.status ?? '', rrId: run.rrId ?? '', reportDocId: run.reportDocId ?? '',
    done: run.status === 'succeeded', partial: run.status === 'partial', error: run.error ?? '',
    quality: run.quality ?? null,
  })
  const researchJobClient = {
    async start(input = {}) { return normalizeResearchJob((await researchApi('run', input)).run) },
    async status(runId) { return normalizeResearchJob((await researchApi('run?id=' + encodeURIComponent(runId))).run) },
    async stop(runId) { return researchApi('stop', { runId }) },
    async resume(runId) { return normalizeResearchJob((await researchApi('run', { resumeRunId: runId })).run) },
  }
  function registerResearchPage(ctx,components={}) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-legal-research', id: 'juscite-legal-research', scope: 'application', category: 'cases', label: '法规深研', order: 20 }, props => h(ResearchPage, {...props,...components}))
  }
export { registerResearchPage, useImprovePrompt, researchJobClient }

export function DurableResearch({request}) {
  const [runs,setRuns]=useState([]),[run,setRun]=useState(),[error,setError]=useState(''),[artifact,setArtifact]=useState()
  const [form,setForm]=useState({mode:'single',query:'',caseId:'',documents:'',text:'',model:'',targetLang:'英语',glossary:''})
  const [busy,setBusy]=useState(false),[confirmRevision,setRevision]=useState('')
  const active=useRef(0)
  const call=(path,body)=>request('juscite-workspace/'+path,body)
  const refresh=async()=>setRuns((await call('research/runs')).runs)
  useEffect(()=>{refresh().catch(e=>setError(e.message));return()=>{active.current++}},[])
  useEffect(()=>{
    if(run?.status!=='running'||run.interrupted)return
    let disposed=false,timer
    async function poll(){
      try{
        const next=(await call('research/run?id='+run.id)).run
        if(disposed)return
        setRun(next)
        if(next.status==='running')timer=setTimeout(poll,600)
        else await refresh()
      }catch(e){if(!disposed)setError(e.message)}
    }
    timer=setTimeout(poll,300)
    return()=>{disposed=true;clearTimeout(timer)}
  },[run?.id,run?.status])
  async function action(path,body) {
    const ticket=++active.current
    setBusy(true);setError('');setArtifact(null);setRevision('')
    try {
      const value=await call(path,body)
      if(active.current!==ticket)return
      if(value.run)setRun(value.run)
      if(value.artifact)setArtifact(value.artifact)
      await refresh()
    }catch(e){
      if(active.current!==ticket)return
      setError(e.message)
      if(e.code==='source_stale')setRevision(e.payload.revision)
    }finally{if(active.current===ticket)setBusy(false)}
  }
  const field=(key,label,area=false)=>h('label',null,label,h(area?'textarea':'input',{value:form[key],rows:area?4:undefined,
    onChange:event=>setForm({...form,[key]:event.target.value})}))
  const button=(label,fn,disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:fn},label)
  const status=s=>h('strong',{style:{color:({running:'#2878bd',draft:'#667538',failed:'#c04742',partial:'#ad651b',stale:'#9b549c',succeeded:'#287961'})[s]||'inherit'}},
    ({running:'进行中',draft:'草稿待核',failed:'失败',partial:'部分完成',stale:'来源已变化',queued:'等待',skipped:'跳过',succeeded:'阶段完成'})[s]||s)
  const mode=form.mode
  const documentIds=form.documents.split(/[,，\s]+/).filter(Boolean)
  return h('section',{className:'juscite-research'},h('style',null,css),
    h('h2',null,'深研任务与法律翻译'),
    h('div',{className:'jr-scope'},h('select',{'aria-label':'工作模式',value:mode,onChange:e=>setForm({...form,mode:e.target.value})},
      h('option',{value:'single'},'单代理研究'),h('option',{value:'strict'},'严格模式'),h('option',{value:'translate'},'逐段翻译')),
      field('caseId','案件编号（可选）')),
    mode==='translate'?h(React.Fragment,null,
      h('div',{className:'jr-scope'},field('model','已配置的模型编号'),field('targetLang','目标语言'),field('glossary','术语表')),
      field('text','每段一行，空行标记未译',true),
      button('开始翻译并预览',()=>action('translate',{model:form.model,targetLang:form.targetLang,caseId:form.caseId,glossary:form.glossary,segments:form.text.split(/\r?\n/)}),!form.text.trim()||!form.model.trim())):
      h(React.Fragment,null,field('documents','文书编号（可选，逗号分隔）'),field('query','研究问题',true),
        button('启动研究',()=>action('research/run',{query:form.query,mode,caseId:form.caseId,documentIds}),!form.query.trim())),
    error&&h('p',{role:'alert'},error),
    h('ul',null,runs.map(r=>h('li',{key:r.id},status(r.status),' ',button(r.request,()=>action('research/run?id='+r.id))))),
    run&&h('article',{className:'jr-panel'},
      h('h3',null,run.request,' ',status(run.status)),h('p',null,run.error||'材料、译文和法律效力待律师复核。'),
      run.interrupted&&button('核实中断前费用后，确认恢复',()=>action('research/run',{resumeRunId:run.id,confirmRestart:true})),
      run.status==='running'&&!run.interrupted&&button('停止作业',()=>action('research/stop',{runId:run.id})),
      !run.eventFailures.length&&!(run.mode==='translate'&&run.reportDocId)&&(['failed','partial','stale'].includes(run.status)||confirmRevision)&&button(confirmRevision?'确认按新版本重跑（可能产生费用）':'从未完成阶段重试',()=>action('research/run',{resumeRunId:run.id,confirmRevision})),
      run.stages.map((s,i)=>h('details',{key:i},h('summary',null,s.name,' ',status(s.status)),
        h('p',null,s.error,' · ',s.fallback?'已回退':'未回退'),
        s.artifactIds.map((id,n)=>h('div',{key:id},button((s.failedArtifactId===id?'失败草稿':'阶段产物')+' '+(n+1),()=>action('research/artifact?runId='+run.id+'&artifactId='+id)))))),
      artifact&&h('pre',null,JSON.stringify(artifact,null,2)),
      run.partialReport&&h('details',null,h('summary',null,'已得草稿'),h('pre',null,run.partialReport)),
      run.candidates.map(c=>h('article',{key:c.id},h('p',null,c.name,' · ',c.span.join('–'),' · ',c.quote),
        c.status==='pending'?['accept','reject'].map(decision=>h('span',{key:decision},button(decision==='accept'?'采纳':'驳回',()=>action('research/confirm-candidates',{runId:run.id,id:c.id,decision})))):c.fid||'已驳回')),
      run.segments&&h('table',null,h('thead',null,h('tr',null,h('th',null,'原文'),h('th',null,'译稿'),h('th',null,'未核项'))),
        h('tbody',null,run.segments.map(s=>h('tr',{key:s.index},h('td',null,s.index,' ',s.source),h('td',null,s.translation||'未译'),h('td',null,s.unverified.join('、')))))),
      run.reportDocId?h('p',null,'文书编号 ',run.reportDocId):
        run.segments&&button('保存到新文书',()=>action('translate/save',{jobId:run.id,sourceRevision:run.sourceRevision,previewVersion:run.completedAt}),run.status==='running'||!run.segments.some(s=>s.translation))))
}

/* ── P13-W07 研究作业管线界面（A0814/A0908/A1240/A1294/A1295/A1321）──
 * 复用本文件既有 researchApi/css/样式与宿主 React；不复制 P05-W16 已建的 ResearchPage/
 * registerResearchPage，重名导出统一用本包前缀。公开 trace 只显示固定枚举标签与时间，
 * 后端任意 message（含 URL/凭据）不渲染；原始工具记录另走 traceRefs/raw 面。 */

const P13W07_STAGE_LABELS = new Set(['范围', '检索', '事实整理', '审校', '草稿', '保存', '核验', '委托', '处理中'])
const p13w07Label = (value) => (P13W07_STAGE_LABELS.has(value) ? value : '处理中')
const p13w07Time = (value) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour12: false })
}

export function StageTraceList({ stages = [] }) {
  const rows = Array.isArray(stages) ? stages : []
  return h('details', { className: 'jr-panel', 'data-stage-trace': '' },
    h('summary', null, '阶段进度（固定标签与时间，可折叠） · ' + rows.length + ' 段'),
    rows.length === 0
      ? h('p', { className: 'jr-muted' }, '尚无阶段记录。')
      : h('ol', { className: 'jr-gaps' }, rows.map((stage, index) => h('li', { key: index, 'data-stage-label': p13w07Label(stage?.label) },
        h('strong', null, p13w07Label(stage?.label)), ' · ', String(stage?.state ?? '处理中'),
        p13w07Time(stage?.at) ? ' · ' + p13w07Time(stage?.at) : '',
        p13w07Time(stage?.endedAt) ? ' – ' + p13w07Time(stage.endedAt) : ''))))
}

export function QualityGapPanel({ quality = null, draft = '', onOpenDraft }) {
  const gaps = Array.isArray(quality?.gaps) ? quality.gaps : []
  const body = typeof draft === 'string' ? draft : ''
  return h('section', { className: 'jr-panel', 'data-quality-panel': quality?.status ?? '' },
    h('h3', null, '质量门'),
    h('p', { role: 'status' }, '状态：' + (quality?.status ?? '未评估') + ' · ' + (quality?.verified ? '已核验' : '未标已核验')),
    gaps.length > 0
      ? h('div', null, h('h4', null, '具名缺口（' + gaps.length + '）'),
        h('ul', { className: 'jr-gaps', 'data-quality-gaps': '' }, gaps.map((gap, index) => h('li', { key: index, 'data-gap-code': gap?.code ?? '' },
          h('code', null, String(gap?.code ?? 'gap')), ' · ', String(gap?.message ?? '')))))
      : h('p', { className: 'jr-muted' }, '无缺口。'),
    body.trim() !== '' && h('details', { 'data-draft-openable': '' },
      h('summary', null, '打开草稿正文（失败/取消稿仍保留）'),
      onOpenDraft && h('button', { type: 'button', onClick: () => onOpenDraft(body) }, '载入草稿'),
      h('pre', null, body)))
}

export function DelegatePanel({ run = null, roles = [], onChanged = () => {} }) {
  const [pickedRoles, setPickedRoles] = useState([])
  const [task, setTask] = useState('')
  const [delegate, setDelegate] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const frozenSources = Array.isArray(run?.frozen?.sources) ? run.frozen.sources : []
  const chosen = roles.filter(role => pickedRoles.includes(role.roleAssetId))
  async function startDelegate() {
    if (!run?.id || chosen.length === 0 || !task.trim()) return
    setBusy(true); setError('')
    try {
      const role = chosen[0]
      const value = await researchApi('delegate', {
        runId: run.id, message: '@' + role.name + ' ' + task, roleAssetId: role.roleAssetId,
        task, boundManifestId: run.manifestId,
      })
      setDelegate(value.delegate)
      onChanged(value.delegate)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  async function pinDraft() {
    if (!delegate?.delegateId) return
    setBusy(true); setError('')
    try {
      const value = await researchApi('delegate', { action: 'pin', delegateId: delegate.delegateId })
      setDelegate(value.delegate)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return h('section', { className: 'jr-panel', 'data-delegate-panel': '' },
    h('h3', null, '@角色委托（只读本次冻选材料）'),
    h('p', { className: 'jr-muted' }, '仅本次明确选中的真实 roleAssetId 可委托；子回合无用户记忆、不使用未选材料。'),
    h('div', { className: 'jr-scope' }, roles.map(role => h('label', { key: role.roleAssetId, className: 'jr-check' },
      h('input', { type: 'checkbox', checked: pickedRoles.includes(role.roleAssetId),
        onChange: event => setPickedRoles(event.target.checked ? [...pickedRoles, role.roleAssetId] : pickedRoles.filter(id => id !== role.roleAssetId)) }),
      role.name + (role.slug ? '（' + role.slug + '）' : '')))),
    h('p', { className: 'jr-muted' }, '冻结材料：' + (frozenSources.length ? frozenSources.map(item => item.title + ' v' + item.revision).join('；') : '无')),
    h('label', null, '委托任务', h('input', { value: task, onChange: event => setTask(event.target.value), 'aria-label': '委托任务' })),
    h('button', { type: 'button', disabled: busy || !run?.id || chosen.length === 0 || !task.trim(), onClick: startDelegate }, '委托所选角色'),
    error && h('p', { role: 'alert', className: 'jr-error' }, error),
    delegate && h('div', { 'data-delegate-result': delegate.state },
      h('p', null, '委托状态：' + delegate.state + (delegate.code ? '（' + delegate.code + '）' : '')),
      h('p', null, '子会话：' + (delegate.threadId || '待分配') + ' · 子回合：' + (delegate.turnId || '待分配')),
      delegate.toolCalls?.length > 0 && h('ul', { className: 'jr-gaps' }, delegate.toolCalls.map((call, index) => h('li', { key: index },
        call.tool + ' · callId ' + call.callId + (call.isError ? ' · 失败' : '')))),
      delegate.error && h('p', { role: 'alert', className: 'jr-error' }, delegate.error),
      delegate.raw && h('pre', null, delegate.raw),
      delegate.state === 'completed' && !delegate.pinned && h('button', { type: 'button', disabled: busy, onClick: pinDraft }, '明确 pin 到 docs（未 pin 不伪最终消息）'),
      delegate.pinned && h('p', null, '已 pin 文书 ' + delegate.pinned.documentId + ' v' + delegate.pinned.revision + ' · 源 ' + delegate.pinned.sourceThreadId + ' / ' + delegate.pinned.sourceTurnId)))
}

export function P13W07ResearchPage(props = {}) {
  const [caseId, setCaseId] = useState(props?.caseId || props?.navigationTarget?.caseId || '')
  const [request, setRequest] = useState('')
  const [documentIds, setDocumentIds] = useState('')
  const [strict, setStrict] = useState(false)
  const [run, setRun] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const propRoles = Array.isArray(props.roles) ? props.roles : []
  const [roleOptions, setRoleOptions] = useState(propRoles)
  const roles = roleOptions
  useEffect(() => {
    if (propRoles.length > 0) { setRoleOptions(propRoles); return }
    let live = true
    void (async () => {
      try {
        const bridge = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
        if (typeof bridge !== 'function') return
        const response = await bridge('/v1/dsh/plugin-api/api/juscite-skills/assets?type=agent', 'GET')
        const payload = JSON.parse(response.body ?? '{}')
        const rows = Array.isArray(payload.assets) ? payload.assets.filter(asset => asset.assetType === 'agent') : []
        if (live) setRoleOptions(rows.map(asset => ({ roleAssetId: asset.assetId, name: asset.title || asset.assetId, slug: asset.slug ?? asset.assetId })))
      } catch { /* 角色资产列表不可用时保持空列表，不伪造角色 */ }
    })()
    return () => { live = false }
  }, [])
  const loadRun = useCallback(async (runId) => {
    try {
      const value = await researchApi('workflow?id=' + encodeURIComponent(runId))
      setRun(value.run)
      return value.run
    } catch (failure) { setError(failure.message); return null }
  }, [])
  useEffect(() => {
    if (!run?.id || run.state !== 'running') return undefined
    let live = true
    const timer = setInterval(async () => {
      const value = await loadRun(run.id)
      if (live && value && value.state !== 'running') clearInterval(timer)
    }, 700)
    return () => { live = false; clearInterval(timer) }
  }, [run?.id, run?.state, loadRun])
  async function start() {
    setBusy(true); setError(''); setNotice('')
    try {
      const ids = documentIds.split(/[,，\s]+/).map(value => value.trim()).filter(Boolean)
      const value = await researchApi('workflow', {
        caseId, request, mode: strict ? 'strict' : 'normal', documentIds: ids,
        roles, clientRequestId: 'p13w07-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      })
      setRun(value.run)
      setNotice(value.duplicate ? '重复点击已复用同一研究作业（只一个接纳回合）。' : '研究作业已发起：阶段可折叠回看，失败只补未完成步骤。')
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  async function resumeRun() {
    if (!run?.id) return
    setBusy(true); setError('')
    try { const value = await researchApi('resume', { runId: run.id }); setRun(value.run); setNotice('已校验身份并续跑未完成步骤。') }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  async function cancelRun() {
    if (!run?.id) return
    setBusy(true); setError('')
    try { const value = await researchApi('cancel', { runId: run.id }); setRun(value.run); setNotice('已请求停止并收尾该作业（草稿保留、不标已核验）。') }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  const running = run?.state === 'running'
  return h('main', { className: 'juscite-research', 'aria-label': '研究作业' },
    h('style', null, css),
    h('header', null, h('h1', null, '研究作业'),
      h('p', { className: 'jr-muted' }, '质量闸 · 阶段 trace · 断点续跑 · @角色委托 · 案件级收口（失败重启只补未完成步骤，不重复花钱）')),
    error && h('p', { role: 'alert', className: 'jr-error' }, error),
    notice && h('p', { role: 'status' }, notice),
    h('section', { className: 'jr-panel' },
      h('h2', null, '发起研究作业'),
      h('div', { style: { display: 'grid', gap: 10, maxWidth: 760 } },
        h('label', null, '案件 id', h('input', { value: caseId, onChange: event => setCaseId(event.target.value), disabled: busy || running, 'aria-label': '研究作业案件' })),
        h('label', null, '研究目标/问题', h('textarea', { rows: 3, value: request, onChange: event => setRequest(event.target.value), disabled: busy || running, 'aria-label': '研究目标' })),
        h('label', null, '已选材料 id（逗号分隔）', h('input', { value: documentIds, onChange: event => setDocumentIds(event.target.value), disabled: busy || running, 'aria-label': '已选材料' })),
        h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: strict, onChange: event => setStrict(event.target.checked), disabled: busy || running }), '严格分阶段（缺前置不能进下一步）'),
        h('button', { type: 'button', disabled: busy || running || !caseId.trim() || !request.trim(), onClick: start }, running ? '研究进行中…' : '发起研究作业'))),
    run && h('section', { className: 'jr-panel', 'data-research-workflow': run.state },
      h('h2', null, '作业步骤'),
      h('p', { role: 'status' }, '状态：' + run.state + ' · runId ' + run.id + ' · 续跑次数 ' + (run.resumeCount ?? 0) + ' · 冻结清单 ' + (run.manifestId || '无')),
      run.error && h('p', { role: 'alert', className: 'jr-error' }, run.error),
      h('ol', null, (run.steps ?? []).map(step => h('li', { key: step.stepKey, 'data-step-state': step.state },
        h('strong', null, step.stepKey), ' · ' + step.state + (step.error ? ' · ' + step.error : ''),
        step.piThreadId && step.piTurnId ? ' · ' + step.piThreadId + ' / ' + step.piTurnId : ''))),
      h('div', { style: { display: 'flex', gap: 10 } },
        !running && run.id && h('button', { type: 'button', disabled: busy, onClick: resumeRun }, '续跑未完成步骤'),
        running && h('button', { type: 'button', disabled: busy, onClick: cancelRun }, '停止作业'))),
    run && h(StageTraceList, { stages: run.trace ?? [] }),
    run && h(QualityGapPanel, { quality: run.quality, draft: run.draft }),
    run && h(DelegatePanel, { run, roles }))
}

export function registerResearchWorkPage(props = {}) {
  return h(P13W07ResearchPage, props)
}

export function installResearchWorkPage(ctx, components = {}) {
  ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-research', id: 'workspace-research', scope: 'application', category: 'desktop', label: '研究作业', order: 26 },
    props => h(P13W07ResearchPage, { ...props, ...components }))
}
