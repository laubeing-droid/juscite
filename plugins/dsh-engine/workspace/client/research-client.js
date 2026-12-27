import { h, useState, useEffect, useRef, useCallback, apiRequest, WS_ROOT, safeJson } from './ws-parts/api.js'
import {
  researchApi, css, statusLabels, readinessTitles,
  subscribeDraft, ProvisionalStream, LawReviewPanel,
  researchDeliverySummary, DeliveryCardPanel, useImprovePrompt, researchJobClient,
} from './ws-parts/research-shared.js'
import {
  DurableResearch, StageTraceList, QualityGapPanel, DelegatePanel,
  P13W07ResearchPage, registerResearchWorkPage, installResearchWorkPage,
} from './ws-parts/research-durable.js'

export {
  subscribeDraft, ProvisionalStream, LawReviewPanel, researchDeliverySummary, DeliveryCardPanel,
  useImprovePrompt, researchJobClient, DurableResearch, StageTraceList, QualityGapPanel,
  DelegatePanel, P13W07ResearchPage, registerResearchWorkPage, installResearchWorkPage,
}

function ResearchMaterialPicker({ props, mode, running, busy, caseId, scope, useThread, setUseThread, offline, setOffline, route, setRoute, materials, picked, setPicked, follow, setFollow, run, listMaterials }) {
  if (mode === 'strict') return null
  const showFollow = mode === 'material-question' && (run?.envelope?.decision || ['clarification', 'rule_digest'].includes(run?.kind)) && run.caseId === caseId && JSON.stringify(run.documentIds) === JSON.stringify(picked)
  return h('fieldset', { disabled: running || busy },
    h('legend', null, mode === 'material-question' ? '材料问答 · 仅所选材料可作为证据' : '普通研究 · 未勾选时按下方案卷开关授权，勾选后限所选片段'),
    props.activeThreadId && h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: useThread, onChange: e => setUseThread(e.target.checked) }), '限当前会话已选附件（含案卷文件、PDF 与文书）'),
    mode === 'material-question' && h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: offline, onChange: e => setOffline(e.target.checked) }), '离线规则摘要，不调用模型'),
    h('button', { type: 'button', disabled: !caseId || !scope.caseMaterials, onClick: listMaterials }, '读取本案文档列表'),
    mode === 'material-question' && h('label', null, '问题路由', h('select', { value: route, onChange: e => setRoute(e.target.value) },
      ['自动', '目录统计', '事实检索', '多文档对比', '知识库+卷宗'].map(v => h('option', { key: v }, v)))),
    materials.map(d => h('label', { key: d.id, className: 'jr-check' }, h('input', { type: 'checkbox', checked: picked.includes(d.id), onChange: e => { setFollow(false); setPicked(e.target.checked ? [...picked, d.id] : picked.filter(id => id !== d.id)) } }), d.title + ' v' + d.revision)),
    showFollow && h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: follow, onChange: e => setFollow(e.target.checked) }), '接上轮追问，重新检索最新版本'))
}

function ResearchFormSection({ state, actions, props }) {
  const { caseId, request, mode, scope, fallbackModelId, run, busy, running, picked, improve } = state
  const { setCaseId, setMaterials, setPicked, setFollow, setRequest, setMode, setScope, setFallbackModelId, applyImprove, start, stop, resume } = actions
  return h('section', { className: 'jr-panel' }, h('h2', null, '发起研究'),
    h('div', { style: { display: 'grid', gap: 10, maxWidth: 760 } },
      h('label', null, '案件 id（可选）', h('input', { value: caseId, onChange: e => { setCaseId(e.target.value); setMaterials([]); setPicked([]); setFollow(false) }, disabled: busy || running, 'aria-label': '案件 id' })),
      h(ResearchMaterialPicker, { props, ...state, ...actions }),
      h('label', null, '研究问题', h('textarea', { value: request, rows: 3, onChange: e => setRequest(e.target.value), disabled: running, 'aria-label': '研究问题' }),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('button', { type: 'button', 'aria-label': '改写研究问题', disabled: busy || running || request.trim() === '' || improve.improveState === 'loading', onClick: () => void improve.improve(request) }, improve.improveState === 'loading' ? '改写中…' : '改写提示（只改指令组织）'),
          improve.improveState === 'loading' && h('button', { type: 'button', onClick: () => void improve.cancelImprove() }, '取消改写'),
          improve.improveState === 'preview' && improve.improveResult && h('button', { type: 'button', onClick: applyImprove }, '应用改写'),
          improve.improveState === 'nochange' && h('span', { className: 'jr-muted' }, '原提示已足够清晰，未改（保原值）。'))),
      improve.improveError && h('p', { role: 'alert', className: 'jr-error' }, '提示改写：' + improve.improveError),
      improve.improveState === 'preview' && improve.improveResult && h('div', { className: 'jr-panel', 'data-improve-preview': '' },
        h('h2', null, '改写预览（不自动覆盖正文）'), h('pre', null, improve.improveResult.improved),
        request !== improve.improveResult.original && h('p', { className: 'jr-muted' }, '原提示在你改写期间又有修改：此结果只作预览，不覆盖正文；需要时重新点改写。')),
      h('div', { className: 'jr-scope' },
        h('label', null, '研究模式', h('select', { value: mode, onChange: e => setMode(e.target.value), disabled: running, 'aria-label': '研究模式' },
          h('option', { value: 'material-question' }, '材料问答（所选案卷）'), h('option', { value: 'normal' }, '普通（单代理自主）'), h('option', { value: 'strict' }, '严格核验（多阶段，较慢）'))),
        h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.caseMaterials, disabled: running, onChange: e => setScope(s => ({ ...s, caseMaterials: e.target.checked })) }), '读本案材料'),
        h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.localKnowledge, disabled: running, onChange: e => setScope(s => ({ ...s, localKnowledge: e.target.checked })) }), '查本地法库'),
        h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.web, disabled: running, onChange: e => setScope(s => ({ ...s, web: e.target.checked })) }), '允许外网来源（按当次实际执行记录）'),
        h('label', null, '法域过滤（可空）', h('input', { value: scope.jurisdiction, onChange: e => setScope(s => ({ ...s, jurisdiction: e.target.value })), disabled: running, placeholder: '如：福建', 'aria-label': '法域过滤' })),
        h('label', null, 'fallback 模型（可选，A0903）', h('input', { value: fallbackModelId, onChange: e => setFallbackModelId(e.target.value), disabled: running, placeholder: 'served catalog 内 id', 'aria-label': 'fallback 模型' }))),
      h('div', { style: { display: 'flex', gap: 10 } },
        h('button', { type: 'button', onClick: () => start(), disabled: busy || running || request.trim() === '' || (mode === 'material-question' && !picked.length) }, running ? '研究进行中…' : '发起研究'),
        run?.id && running && h('button', { type: 'button', onClick: stop, disabled: busy }, '停止（真实终结后台回合）'),
        run?.mode !== 'material-question' && run?.id && !running && ['failed', 'cancelled'].includes(run.status) && h('button', { type: 'button', onClick: resume, disabled: busy }, '按同一记录续做'))))
}

function ResearchManifestAndQuestion({ run, caseId, busy, running, mode, picked, location, locate, start }) {
  return h('div', null,
    run.manifest && h('section', null, h('h3', null, '本次授权与片段覆盖 · ' + run.caseId),
      run.manifest.map(row => h('details', { key: row.documentId }, h('summary', null, row.filename + ' v' + row.revision + ' · 文本 ' + row.covered + '/' + row.totalChars + ' 字 · 未读 ' + row.remaining + ' 字 · ' + row.imageStatus),
        h('p', null, '共 ' + row.totalPages + ' 页，空白或需识别页 ' + (row.missingPages.join('、') || '无')),
        row.ranges.map(r => h('p', { key: r.page + '-' + r.span[0] }, '第 ' + r.page + ' 页 · ' + r.span.join('–'))))),
      run.excerpts?.map((c, i) => h('button', { type: 'button', key: i, disabled: busy || running || caseId !== run.caseId, onClick: () => locate(i) }, '回原页 · ' + c.name + ' 第' + c.page_no + '页')),
      location && h('div', { role: 'status' }, location.gap || h('div', null,
        h('strong', null, (location.state === 'reanchored' ? '重新定位 · ' : '当前版本 · ') + location.filename + ' v' + location.revision + ' 第' + location.page + '页'),
        h('pre', { style: { maxHeight: 360, overflow: 'auto', whiteSpace: 'pre-wrap' } },
          [...location.text].slice(0, location.span[0]).join(''), h('mark', null, [...location.text].slice(...location.span).join('')), [...location.text].slice(location.span[1]).join(''))))),
    run.mode === 'material-question' && h('article', null,
      h('h3', null, run.plan.mode + ' · ' + run.request),
      h('p', null, run.notice || run.error || (run.kind === 'rule_digest' ? '规则检索摘要，模型未调用，需回原页' : '仅核对引用格式、范围与来源，语义和金额未核验。')),
      run.kind === 'insufficient_evidence' && h('strong', { role: 'status' }, '资料不足 · 未形成结论'),
      run.kind === 'clarification' && run.options.map((d, i) => h('button', { type: 'button', key: d.id, disabled: busy || running || mode !== 'material-question' || JSON.stringify(run.documentIds) !== JSON.stringify(picked), onClick: () => start(d.id) }, (i + 1) + ' · ' + d.title + ' v' + d.revision + ' · ' + d.id.slice(-6))),
      run.kind === 'rule_digest' && h('div', null, h('a', { download: '规则摘要.md', href: 'data:text/markdown;charset=utf-8,' + encodeURIComponent(run.markdown) }, '下载 Markdown 草稿'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, run.markdown)),
      run.lawCandidates && h('p', null, '法库目录候选（未核条文）：' + (run.lawCandidates.map(l => l.title).join('、') || '无匹配')),
      run.envelope?.decision && h('div', null,
        h('strong', null, ({ supported: '有材料支持（待核）', unrelated: '无关', insufficient: '资料不足' })[run.envelope.decision]),
        h('p', null, run.envelope.reason + ' · 严格输出 ' + run.envelope.strict), h('pre', null, run.envelope.answer),
        run.envelope.contexts.map((c, i) => h('details', { key: i }, h('summary', null, '资料' + (i + 1) + ' · ' + c.name + ' v' + c.revision + ' 第' + c.page_no + '页 ' + c.span.join('–')), h('pre', null, c.quote))),
        h('pre', null, run.envelope.collaboration.appendix))))
}

function ResearchRunSection({ run, props, caseId, busy, running, mode, picked, location, locate, start, setRun, setError }) {
  const readiness = run?.caseReadiness, gaps = run?.quality?.gaps ?? []
  const DeliveryPanel = props.DeliveryPanel || globalThis.__jusciteLegalDeliveryPanel || null
  return h('section', { className: 'jr-panel', 'data-research-run': '' },
    h('h2', null, '当前任务'),
    h('p', { role: 'status' }, '状态：' + (run.mode === 'material-question' && run.status === 'succeeded' ? '已交付 · 待律师复核' : statusLabels[run.status] ?? run.status) + ' · runId ' + run.id + (run.rrId ? ' · 记录 ' + run.rrId : '')),
    h(ResearchManifestAndQuestion, { run, caseId, busy, running, mode, picked, location, locate, start }),
    run.stream && !(run.mode === 'material-question' && run.envelope?.decision) && h(props.ProvisionalStream || ProvisionalStream, { key: run.stream.turnId, stream: run.stream }),
    run.mode !== 'material-question' && !['running', 'stopping'].includes(run.status) && h(props.LawReviewPanel || LawReviewPanel, { key: run.id, run, setRun, setError }),
    run.mode === 'normal' && !running && run.caseId === caseId.trim() && DeliveryPanel && h(DeliveryPanel, { key: run.id + run.status, runId: run.id, caseId: run.caseId }),
    run.reportDocId && h('p', null, '报告已写入文书：' + run.reportDocId),
    h(DeliveryCardPanel, { run }),
    run.scope && h('p', { className: 'jr-muted' }, '本次范围（已冻结）：' + ['caseMaterials: ' + (run.scope.caseMaterials ? '开' : '关'), 'localKnowledge: ' + (run.scope.localKnowledge ? '开' : '关'), 'web: ' + (run.scope.web ? '开' : '关'), 'jurisdiction: ' + (run.scope.jurisdiction || '（未设）') + (run.scope.jurisdictionStatus === 'unavailable' ? '（法域库不可用：unavailable，不冒充）' : '')].join(' · ')),
    readiness && h('div', null,
      h('p', null, '案例检索就绪门：' + (readiness.ready ? '可用' : (readinessTitles[readiness.issue] ?? readiness.issue ?? '不可用'))),
      ...(readiness.providers ?? []).map((provider, index) => h('p', { key: index, className: 'jr-muted' }, provider.name + '：' + provider.status)),
      !readiness.ready && h('p', { className: 'jr-muted' }, '未执行不宣称真实类案已检索；模型不得凭记忆生成案号。')),
    gaps.length > 0 && h('div', null, h('h2', null, '未核缺口（逐条）'), h('ul', { className: 'jr-gaps' }, gaps.map((gap, index) => h('li', { key: index }, gap)))),
    run.status === 'partial' && h('p', { className: 'jr-muted' }, '部分完成：正文保留可阅读/导出，但核验未完成——不标 done。'),
    run.partialReport && h('div', null, h('h2', null, '当前草稿正文'), h('pre', null, run.partialReport)),
    run.quality?.coverage && h('p', { className: 'jr-muted' }, '覆盖口径：实读来源 ' + (run.quality.coverage.evidence ?? 0) + ' · 检索词 ' + (run.quality.coverage.queries ?? 0) + ' · 报告引用 ' + (run.quality.coverage.citedEvidence ?? 0)))
}

function useResearchPolling(run, setRun, setEvents, setError, draftRef) {
  const pendingRef = useRef(null), flushTimer = useRef(null)
  const scheduleFlush = useCallback(apply => {
    pendingRef.current = apply
    if (flushTimer.current) return
    flushTimer.current = setTimeout(() => { flushTimer.current = null; const fn = pendingRef.current; pendingRef.current = null; if (fn) fn() }, 240)
  }, [])
  useEffect(() => () => { if (flushTimer.current) clearTimeout(flushTimer.current) }, [])
  const handleReplaceFrame = useCallback(frame => {
    const revision = Number(frame.revision ?? 0)
    if (revision && revision < draftRef.current.revision) return
    draftRef.current = { revision, text: String(frame.text ?? ''), sources: Array.isArray(frame.sources) ? frame.sources : [] }
    scheduleFlush(() => setRun(prev => ({ ...(prev ?? {}), partialReport: draftRef.current.text, sources: draftRef.current.sources })))
  }, [scheduleFlush, setRun, draftRef])
  const poll = useCallback(async runId => {
    try {
      const next = (await researchApi('run?id=' + encodeURIComponent(runId))).run ?? {}
      if (next.replacedFrame) handleReplaceFrame(next.replacedFrame)
      scheduleFlush(() => setRun(cur => cur?.id === runId && !(cur.mode === 'material-question' && (cur.status !== 'running' || (cur.stream?.seq ?? 0) > (next.stream?.seq ?? 0))) ? next : cur))
      return next
    } catch (failure) { setError(failure.message); return null }
  }, [handleReplaceFrame, scheduleFlush, setRun, setError])
  useEffect(() => {
    if (!run?.id || (run.review?.status !== 'running' && !['running', 'stopping'].includes(run.status))) return
    let live = true
    const timer = setInterval(async () => { const next = await poll(run.id); if (live && next && next.review?.status !== 'running' && !['running', 'stopping'].includes(next.status)) clearInterval(timer) }, 1500)
    return () => { live = false; clearInterval(timer) }
  }, [run?.id, run?.status, run?.review?.status, poll])
  useEffect(() => {
    if (!run?.id || !run.rrId) return
    void (async () => {
      try {
        let offset = 0; const collected = []
        for (;;) {
          const page = await researchApi('event?runId=' + encodeURIComponent(run.id) + '&offset=' + offset + '&limit=50')
          collected.push(...(page.items ?? []))
          if (page.next_offset == null) break
          offset = page.next_offset
        }
        setEvents(collected)
      } catch (failure) { setError(failure.message) }
    })()
  }, [run?.id, run?.rrId, setEvents, setError])
  return poll
}

function usePendingResearchIntent(props, setCaseId, setRequest, setNotice, setError) {
  useEffect(() => {
    const pendingIntent = props.pendingIntent
    if (!pendingIntent) return
    props.runApplicationIntent?.(pendingIntent, () => {
      const { id, kind, payload } = pendingIntent
      try {
        if (kind !== 'assistantAsk') throw new Error('法规深研页不支持此动作')
        if (typeof payload.question !== 'string' || !payload.question.trim()) throw new Error('缺少待研究问题')
        if (typeof payload.caseId === 'string') setCaseId(payload.caseId)
        const context = typeof payload.selection === 'string' ? '\n选区：' + payload.selection : ''
        const reference = typeof payload.sourceRef === 'string' ? '\n来源：' + payload.sourceRef : ''
        setRequest(prev => [prev, payload.question + context + reference].filter(Boolean).join('\n'))
        setNotice('已填入研究草稿。请确认后开始。')
      } catch (error) { setError(error.message) } finally { props.ackApplicationIntent?.(id) }
    })
  }, [props.pendingIntent])
}

function ResearchPage(props = {}) {
  const [caseId, setCaseId] = useState(props?.caseId || props?.navigationTarget?.caseId || ''), [request, setRequest] = useState('')
  const [materials, setMaterials] = useState([]), [picked, setPicked] = useState([]), [route, setRoute] = useState('自动')
  const [follow, setFollow] = useState(false), [offline, setOffline] = useState(false), [useThread, setUseThread] = useState(false)
  const [location, setLocation] = useState(null), [mode, setMode] = useState('normal'), [fallbackModelId, setFallbackModelId] = useState('')
  const [scope, setScope] = useState({ caseMaterials: true, localKnowledge: true, web: false, jurisdiction: '' })
  const [run, setRun] = useState(null), [events, setEvents] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const materialThreadId = useThread ? props.activeThreadId : undefined, draftRef = useRef({ revision: 0, text: '', sources: [] })
  useEffect(() => { setPicked([]); setMaterials([]); setFollow(false); setRun(null); setLocation(null); setEvents([]) }, [caseId, materialThreadId])
  usePendingResearchIntent(props, setCaseId, setRequest, setNotice, setError)
  const poll = useResearchPolling(run, setRun, setEvents, setError, draftRef)
  const runBusy = async fn => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const locate = index => runBusy(async () => { setLocation(null); setLocation(await apiRequest(WS_ROOT + '/documents/locate', { caseId, runId: run.id, index }, '原件无法访问，请核对授权和案件。旧稿保留。')) })
  const listMaterials = () => runBusy(async () => { const { run: list } = await researchApi('run', { mode: 'material-question', caseId, scope, materialThreadId, listOnly: true }); setMaterials(list.available); setPicked([]); setFollow(false); setNotice(list.possiblyLimited ? '仅列出最近 200 份，请确认所选范围。' : '请选择本轮材料。') })
  const start = choiceId => runBusy(async () => {
    setLocation(null); setNotice(''); draftRef.current = { revision: 0, text: '', sources: [] }
    const value = await researchApi('run', { caseId, request, mode, scope, ...(picked.length && mode !== 'strict' ? { documentIds: picked, materialThreadId } : {}), ...(mode === 'material-question' ? { route, choiceId, use_llm: !offline, previousRunId: follow || choiceId ? run?.id : undefined } : {}), fallbackModelId: fallbackModelId.trim() || undefined })
    setRun(value.run); setFollow(value.run.kind === 'clarification')
    setNotice(mode === 'material-question' ? (value.run.kind || value.run.notice ? '' : '已开始材料问答，回答与引用均需律师复核。') : '研究已发起（runId ' + value.run.id + '）。工具结果完整落在同一研究记录，可分页回看。')
  })
  const stop = () => run?.id && runBusy(async () => { await researchApi('stop', { runId: run.id }); setNotice('已请求停止：后台回合会被真实终结（不是只断开事件流）。'); await poll(run.id) })
  const resume = () => run?.id && runBusy(async () => { const value = await researchApi('run', { resumeRunId: run.id }); setRun(value.run); setNotice('已按同一研究记录续做，不重复已完成查询。') })
  const running = run?.review?.status === 'running' || ['running', 'stopping'].includes(run?.status ?? '')
  const improve = useImprovePrompt('chat')
  const applyImprove = () => { if (improve.improveResult && improve.improveApplyDecision(improve.improveResult, request).mode === 'apply') { setRequest(improve.improveResult.improved); setNotice('已应用改写后的研究问题（原值保留在改写结果里可对照）。') } }
  return h('main', { className: 'juscite-research', 'aria-label': '法规深研' },
    h('header', null, h('h1', null, '法规深研'), h('p', { className: 'jr-muted' }, '在真实模型回合上检索、精读、审稿；过程与来源完整落在同一研究记录，可分页回看。判例能力以就绪门真实结果为准，未检索到不补造案号。')),
    error && h('p', { role: 'alert', className: 'jr-error' }, error),
    notice && h('p', { role: 'status' }, notice),
    h(ResearchFormSection, { props, state: { caseId, request, mode, scope, fallbackModelId, run, busy, running, materials, picked, route, follow, offline, useThread, improve }, actions: { setCaseId, setMaterials, setPicked, setFollow, setRequest, setMode, setScope, setFallbackModelId, setUseThread, setOffline, setRoute, listMaterials, applyImprove, start, stop, resume } }),
    run && h(ResearchRunSection, { run, props, caseId, busy, running, mode, picked, location, locate, start, setRun, setError }),
    events.length > 0 && h('section', { className: 'jr-panel' }, h('h2', null, '研究记录事件（完整留痕，分页回看）'),
      h('ul', { className: 'jr-gaps' }, events.map(event => h('li', { key: event.id }, event.at + ' · ' + event.tool + '｜参数：' + safeJson(event.input) + '｜完整结果 ' + (event.raw ? event.raw.length + ' 字符（raw 全 JSON 留存）' : '见记录'))))))
}

export function registerResearchPage(ctx, components = {}) {
  ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() }, undefined, 'application')
  ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-legal-research', id: 'juscite-legal-research', scope: 'application', category: 'cases', label: '法规深研', order: 20 }, props => h(ResearchPage, { ...props, ...components }))
}
