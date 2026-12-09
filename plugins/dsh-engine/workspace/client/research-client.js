/* 法规深研页（P05-W16 / A0307 界面 + A0907 四开关 + A0309 缺口呈现 + A0909 流式修正）。
 * 来源登记：channel useLegalResearch.ts 的界面逻辑（240ms 渲染合并、start/stop、
 * 逐点缺口展示）按施工单移植为本文件 registerResearchPage（video-client.js 同款
 * 注册手法）；channel 仓库无许可文件（未授予复制权），此为按施工单的受控移植，
 * 不得标 MIT 或其他宽许可。
 * 补三处：四开关独立复选与法域选择（A0907）、strict/普通模式选择、逐点缺口与
 * partial 保正文不报 done（A0309）；A0909 replace 处理就绪——P04 的 A1229 未就位
 * 时只按普通增量流运行，不假造 replace。 */
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef, useCallback } = React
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
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error?.message || (value.code === 'record_changed' ? '研究记录已被另一窗口更新（record_changed），请刷新后合并两稿。' : '法规深研操作未完成'))
    return value
  }
  const css = `.juscite-research{max-width:1200px;margin:auto;padding:24px;color:var(--ds-text);font:inherit}.juscite-research h1{font-size:24px;margin:6px 0}.juscite-research h2{font-size:16px;margin:10px 0}.juscite-research p,.juscite-research li{font-size:13px;line-height:1.7}.juscite-research button,.juscite-research input,.juscite-research select,.juscite-research textarea{font:inherit;font-size:13px;background:var(--ds-surface-card);color:inherit;border:1px solid var(--ds-border);border-radius:5px;padding:8px 11px}.juscite-research button{cursor:pointer}.juscite-research button:disabled{opacity:.45;cursor:default}.juscite-research label{display:flex;flex-direction:column;gap:6px;font-size:12px}.juscite-research .jr-check{flex-direction:row;align-items:center;gap:8px}.juscite-research .jr-check input{width:15px;height:15px}.juscite-research .jr-panel{padding:18px;border:1px solid var(--ds-border);border-radius:7px;margin:14px 0}.juscite-research .jr-scope{display:flex;gap:18px;flex-wrap:wrap;align-items:center;margin:10px 0}.juscite-research .jr-error{color:var(--ds-danger)}.juscite-research .jr-muted{color:var(--ds-text-muted)}.juscite-research pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;background:var(--ds-surface-subtle);padding:12px;border-radius:6px;max-height:420px;overflow:auto}.juscite-research .jr-gaps{padding-left:18px}.juscite-research .jr-gaps li{margin:4px 0}.juscite-research :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}`
  function ResearchPage(props = {}) {
    const [caseId, setCaseId] = useState(props?.caseId || '')
    const [request, setRequest] = useState('')
    const [mode, setMode] = useState('normal')
    const [scope, setScope] = useState({ caseMaterials: true, localKnowledge: true, web: false, jurisdiction: '' })
    const [fallbackModelId, setFallbackModelId] = useState('')
    const [run, setRun] = useState(null)
    const [events, setEvents] = useState([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    // A0909：replace 处理就绪。P04 的 A1229 provisional/refined/quality SSE 未
    // 就位时服务端只走普通增量轮询（不假造 replace）；收到 replace 帧时：替换
    // 同一草稿缓冲而非 append、sources 按同 revision 整体替换、旧 revision
    // 迟到帧丢弃。draftRef 保存当前草稿 revision。
    const draftRef = useRef({ revision: 0, text: '', sources: [] })
    const pendingRef = useRef(null)
    const flushTimer = useRef(null)
    const scheduleFlush = useCallback((apply) => {
      // channel useLegalResearch.ts 的 240ms 渲染合并：高频状态更新 240ms 合帧。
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
        scheduleFlush(() => setRun(next))
        return next
      } catch (failure) { setError(failure.message); return null }
    }, [handleReplaceFrame, scheduleFlush])
    useEffect(() => {
      if (!run?.id || !['running', 'stopping'].includes(run.status)) return
      let live = true
      const timer = setInterval(async () => { const next = await poll(run.id); if (live && next && !['running', 'stopping'].includes(next.status)) clearInterval(timer) }, 1500)
      return () => { live = false; clearInterval(timer) }
    }, [run?.id, run?.status, poll])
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
    async function start() {
      setBusy(true); setError(''); setNotice('')
      try {
        draftRef.current = { revision: 0, text: '', sources: [] }
        const value = await researchApi('run', { caseId, request, mode, scope, fallbackModelId: fallbackModelId.trim() || undefined })
        setRun(value.run)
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
    const running = ['running', 'stopping'].includes(run?.status ?? '')
    return h('main', { className: 'juscite-research', 'aria-label': '法规深研' },
      h('header', null, h('h1', null, '法规深研'), h('p', { className: 'jr-muted' }, '在真实模型回合上检索、精读、审稿；过程与来源完整落在同一研究记录，可分页回看。判例能力以就绪门真实结果为准，未检索到不补造案号。')),
      error && h('p', { role: 'alert', className: 'jr-error' }, error),
      notice && h('p', { role: 'status' }, notice),
      h('section', { className: 'jr-panel' },
        h('h2', null, '发起研究'),
        h('div', { style: { display: 'grid', gap: 10, maxWidth: 760 } },
          h('label', null, '案件 id（可选）', h('input', { value: caseId, onChange: (event) => setCaseId(event.target.value), disabled: running, 'aria-label': '案件 id' })),
          h('label', null, '研究问题', h('textarea', { value: request, rows: 3, onChange: (event) => setRequest(event.target.value), disabled: running, 'aria-label': '研究问题' })),
          h('div', { className: 'jr-scope' },
            h('label', null, '研究模式', h('select', { value: mode, onChange: (event) => setMode(event.target.value), disabled: running, 'aria-label': '研究模式' },
              h('option', { value: 'normal' }, '普通（单代理自主）'),
              h('option', { value: 'strict' }, '严格核验（多阶段，较慢）'))),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.caseMaterials, disabled: running, onChange: (event) => setScope((s) => ({ ...s, caseMaterials: event.target.checked })) }), '读本案材料'),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.localKnowledge, disabled: running, onChange: (event) => setScope((s) => ({ ...s, localKnowledge: event.target.checked })) }), '查本地法库'),
            h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: scope.web, disabled: running, onChange: (event) => setScope((s) => ({ ...s, web: event.target.checked })) }), '允许外网来源（按当次实际执行记录）'),
            h('label', null, '法域过滤（可空）', h('input', { value: scope.jurisdiction, onChange: (event) => setScope((s) => ({ ...s, jurisdiction: event.target.value })), disabled: running, placeholder: '如：福建', 'aria-label': '法域过滤' })),
            h('label', null, 'fallback 模型（可选，A0903）', h('input', { value: fallbackModelId, onChange: (event) => setFallbackModelId(event.target.value), disabled: running, placeholder: 'served catalog 内 id', 'aria-label': 'fallback 模型' }))),
          h('div', { style: { display: 'flex', gap: 10 } },
            h('button', { type: 'button', onClick: start, disabled: busy || running || request.trim() === '' }, running ? '研究进行中…' : '发起研究'),
            run?.id && running && h('button', { type: 'button', onClick: stop, disabled: busy }, '停止（真实终结后台回合）'),
            run?.id && !running && ['failed', 'cancelled'].includes(run.status) && h('button', { type: 'button', onClick: resume, disabled: busy }, '按同一记录续做')))),
      run && h('section', { className: 'jr-panel', 'data-research-run': '' },
        h('h2', null, '当前任务'),
        h('p', { role: 'status' }, '状态：' + (statusLabels[run.status] ?? run.status) + ' · runId ' + run.id + (run.rrId ? ' · 记录 ' + run.rrId : '')),
        run.reportDocId && h('p', null, '报告已写入文书：' + run.reportDocId),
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
  function registerResearchPage(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-legal-research', id: 'juscite-legal-research', scope: 'case', category: 'cases', label: '法规深研', order: 20 }, props => h(ResearchPage, props))
  }
export { registerResearchPage }
