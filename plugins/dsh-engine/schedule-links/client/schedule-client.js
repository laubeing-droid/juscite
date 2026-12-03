/* The existing schedule owner presents reviewed deadlines and, subsequently, hearings. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-schedule-links/client', factory: function (require) {
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef, useId } = React
  const API = '/v1/dsh/plugin-api/api/juscite-schedule-links'
  async function request(path, body, external = false) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(external ? path : API + path,
      body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value
    try { value = JSON.parse(response.body || '{}') } catch { throw new Error('服务响应无法读取，请刷新重试') }
    if (!response.ok) {
      const error = new Error(response.status === 401 ? '请先登录账户与安全，再读取日程' : value.message || (typeof value.error === 'string' ? value.error : value.error?.message) || '日程操作未完成')
      error.status = response.status; throw error
    }
    return value
  }
  const button = (label, onClick, options = {}) => h('button', { type: 'button', className: 'juscite-schedule-button', onClick, ...options }, label)
  const states = { queued: '未完成', done: '已完成', cancelled: '已取消' }
  const newDeadline = (values = {}) => ({ title: '', mode: 'manual', caseId: '', nodeId: '', dueDate: '', description: '',
    computation: { start: '', applicableOn: '', rule: { name: '', cat: 'custom', unit: 'day', n: '', from: 'next', skip: true, law: '', desc: '' } }, ...values })
  const caseRead = id => request('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(id), undefined, true)
  const calculationOf = form => ({ ...form.computation, rule: { ...form.computation.rule, n: Number(form.computation.rule.n) } })
  function Calculation({ value }) {
    if (!value) return null
    return h('section', { className: 'juscite-schedule-calculation', 'aria-label': '期间计算与来源' },
      h('h3', null, '推算到期日：' + value.result.due),
      h('p', null, `起算日 ${value.input.start} · 规则复核时点 ${value.input.applicableOn}`),
      h('p', null, '具体期间依据：' + value.input.rule.law),
      h('ol', null, value.result.trace.map((line, index) => h('li', { key: index }, line))),
      value.calendars.length ? h('ul', null, value.calendars.map(calendar => h('li', { key: calendar.year },
        `${calendar.year} 年 · ${calendar.version} · ${calendar.source.notice} `,
        calendar.source.url && h('a', { href: calendar.source.url, target: '_blank', rel: 'noreferrer' }, '查看年度来源'),
        h('small', null, `来源发布日期 ${calendar.source.published_on || '未列明'} · 来源核对日期 ${calendar.source.fetched_on || '未列明'}`))))
        : h('p', { className: 'muted' }, '本次为明确不顺延的自然日运算，未借用缺年日历。'),
      h('p', { className: 'muted' }, value.confirmation ? `用户确认于 ${new Date(value.confirmation.confirmedAt).toLocaleString()}；具体法律适用未由系统自动认证。` : '请复核规则、起算事实、适用时点和日历来源；计算不会自动认定本案法定期限。'))
  }
  function DeadlinesPage({ navigationTarget, onNavigateApplication } = {}) {
    const [data, setData] = useState(null), [status, setStatus] = useState('queued'), [windowMode, setWindowMode] = useState('')
    const [caseId, setCaseId] = useState(navigationTarget?.caseId || ''), [query, setQuery] = useState(''), [page, setPage] = useState(1)
    const [cases, setCases] = useState([]), [caseError, setCaseError] = useState(''), [nodes, setNodes] = useState([])
    const [form, setForm] = useState(null), [preview, setPreview] = useState(null), [confirmed, setConfirmed] = useState(false)
    const [detail, setDetail] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [conflict, setConflict] = useState(false)
    const serial = useRef(0), nodeSerial = useRef(0), heading = useId()
    const nameOfCase = id => cases.find(row => row.id === id)?.title || (id ? '关联案件 · ' + id.slice(-6) : '未关联案件')
    async function load() {
      const sequence = ++serial.current; setLoading(true)
      try { const value = await request('/deadlines?' + new URLSearchParams({ status, window: windowMode, caseId, q: query, page, pageSize: 20 })); if (serial.current === sequence) { setData(value); setError('') } }
      catch (failure) { if (serial.current === sequence) setError(failure.message) }
      finally { if (serial.current === sequence) setLoading(false) }
    }
    const open = async id => { const value = await request('/deadlines/item?id=' + encodeURIComponent(id)); setDetail(value); return value }
    useEffect(() => { void load(); const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 30000); return () => { clearInterval(timer); serial.current++ } }, [status, windowMode, caseId, query, page])
    useEffect(() => { let active = true; request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then(value => { if (active) setCases(value.cases || []) }, failure => { if (active) setCaseError(failure.message) }); return () => { active = false } }, [])
    useEffect(() => {
      const sequence = ++nodeSerial.current; setNodes([])
      if (form?.caseId) caseRead(form.caseId).then(value => { if (nodeSerial.current === sequence) { setNodes(value.nodes || []); setCaseError('') } }, failure => { if (nodeSerial.current === sequence) setCaseError(failure.message) })
      return () => { nodeSerial.current++ }
    }, [form?.caseId])
    useEffect(() => {
      let active = true
      const target = navigationTarget
      if (target?.sourceId) void (async () => {
        try {
          let value
          try { value = await request('/deadlines/item?' + new URLSearchParams({ id: target.sourceId, ...(target.caseId ? { caseId: target.caseId } : {}) })) }
          catch (failure) {
            if (failure.status !== 404 || !target.caseId) throw failure
            const source = await caseRead(target.caseId), node = source.nodes?.find(row => row.id === target.sourceId && row.caseId === target.caseId)
            if (!node) throw new Error('所选案件中没有此期限或程序节点，未打开其他案件')
            const linked = await request('/deadlines?' + new URLSearchParams({ caseId: target.caseId, nodeId: node.id, status: 'all' }))
            if (linked.deadlines.length) value = await request('/deadlines/item?id=' + encodeURIComponent(linked.deadlines[0].id))
            else if (active) { setForm(newDeadline({ title: node.name + '期限', caseId: target.caseId, nodeId: node.id })); setPreview(null); setConfirmed(false); setNotice('该程序节点尚未登记期限；请按实际通知或已核对规则填写，不自动沿用工作清单日期。') }
          }
          if (active) { if (value) setDetail(value); if (caseId !== (target.caseId || '') || status !== 'all' || page !== 1) { setData(null); setLoading(true) }; setCaseId(target.caseId || ''); setStatus('all'); setPage(1) }
        } catch (failure) { if (active) setError(failure.message) }
      })()
      else if (target?.caseId) { if (caseId !== target.caseId) { setData(null); setLoading(true) }; setCaseId(target.caseId); setPage(1) }
      return () => { active = false }
    }, [navigationTarget?.sourceId, navigationTarget?.caseId])
    const edit = deadline => {
      setForm(deadline ? newDeadline({ ...deadline, expectedRevision: deadline.revision, caseId: deadline.caseId || '', nodeId: deadline.nodeId || '',
        mode: deadline.calculation ? 'computed' : 'manual', ...(deadline.calculation ? { computation: deadline.calculation.input } : {}) }) : newDeadline({ caseId }))
      setPreview(null); setConfirmed(false); setError(''); setNotice(''); setConflict(false)
    }
    const changeForm = (patch, recalculates = true) => { setForm(current => ({ ...current, ...patch })); if (recalculates) { setPreview(null); setConfirmed(false) } }
    const changeComputation = patch => changeForm({ computation: { ...form.computation, ...patch } })
    const changeRule = patch => changeComputation({ rule: { ...form.computation.rule, ...patch } })
    async function run(action, message) {
      setBusy(true); setError(''); setNotice(''); setConflict(false)
      try { const value = await action(); setNotice(message); return value }
      catch (failure) { setError(failure.message); setConflict(failure.status === 409); return null }
      finally { setBusy(false) }
    }
    const previewPeriod = () => run(async () => { const value = await request('/deadlines/preview', { ...calculationOf(form), caseId: form.caseId, nodeId: form.nodeId }); setPreview(value.calculation); setConfirmed(false) }, '已取得当前预览，请核对后确认保存')
    const save = async event => {
      event.preventDefault()
      if (form.mode === 'computed' && (!preview || !confirmed)) { setError('请先预览并复核当前计算结果'); return }
      const value = await run(() => request('/deadlines/save', { id: form.id, expectedRevision: form.expectedRevision, title: form.title, description: form.description,
        caseId: form.caseId, nodeId: form.nodeId, mode: form.mode, dueDate: form.dueDate,
        ...(form.mode === 'computed' ? { computation: calculationOf(form), confirmed, reviewedDue: preview.result.due, reviewedInput: preview.input, reviewedCalendars: preview.calendars } : {}) }), '期限已保存')
      if (value) { setForm(null); window.dispatchEvent(new Event('juscite-business-facts-changed')); await load(); try { await open(value.deadline.id); if (value.preserved) setNotice('该节点已有期限，已保留原记录；请打开原记录修改或恢复。') } catch (failure) { setError('期限已保存；详情重读未完成：' + failure.message) } }
    }
    const changeState = deadline => next => run(async () => {
      await request('/deadlines/state', { id: deadline.id, status: next, expectedRevision: deadline.revision }); await load(); if (detail?.deadline?.id === deadline.id) await open(deadline.id); window.dispatchEvent(new Event('juscite-business-facts-changed'))
    }, next === 'queued' ? '期限已恢复' : next === 'done' ? '期限已标为完成' : '期限已取消')
    const navigateCase = deadline => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: deadline.caseId, ...(deadline.nodeId ? { sourceId: deadline.nodeId } : {}) }) === false) setError('关联案件入口暂不可用，保存的期限不变') }
    const actions = deadline => h('div', { className: 'juscite-schedule-actions' }, button('详情 / 轨迹', () => run(() => open(deadline.id), '')), button('编辑', () => edit(deadline), { disabled: busy }),
      deadline.status === 'queued' ? button('完成', () => changeState(deadline)('done'), { disabled: busy }) : button('恢复', () => changeState(deadline)('queued'), { disabled: busy }),
      deadline.status === 'queued' && button('取消期限', () => changeState(deadline)('cancelled'), { disabled: busy }), deadline.caseId && button('关联案件', () => navigateCase(deadline), { disabled: busy }))
    const pick = (setter, value, previous) => { if (value === previous && page === 1) return; setData(null); setLoading(true); setter(value); setPage(1) }
    const pages = Math.max(1, Math.ceil((data?.total || 0) / 20))
    return h('section', { className: 'juscite-schedule-page', 'aria-label': '期限管理' },
      h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '期限管理'), h('p', { className: 'muted' }, data ? `当前筛选 ${data.total} 项 · 日期由人工登记或复核确认` : loading ? '正在读取期限…' : '期限汇总暂不可用')), button('登记期限', () => edit(), { className: 'juscite-schedule-button primary', disabled: busy })),
      error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
      caseError && h('p', { className: 'muted' }, '案件或节点清单暂不可读取：' + caseError),
      form && h('form', { className: 'juscite-schedule-editor', 'aria-labelledby': heading, onSubmit: save, onKeyDown: event => { if (event.key === 'Escape' && !busy) setForm(null) } },
        h('h2', { id: heading }, form.id ? '修改期限' : '登记期限'), h('div', { className: 'juscite-schedule-grid' },
          h('label', { className: 'wide' }, '期限标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: event => changeForm({ title: event.target.value }, false) })),
          h('label', null, '关联案件', h('select', { 'aria-label': '关联案件', value: form.caseId, onChange: event => changeForm({ caseId: event.target.value, nodeId: '' }) }, h('option', { value: '' }, '未关联案件'), cases.map(row => h('option', { key: row.id, value: row.id }, row.title)))),
          h('label', null, '程序节点', h('select', { 'aria-label': '程序节点', value: form.nodeId, disabled: !form.caseId, onChange: event => changeForm({ nodeId: event.target.value }) }, h('option', { value: '' }, '不关联节点'), nodes.map(node => h('option', { key: node.id, value: node.id }, node.name)))),
          h('label', { className: 'wide' }, '登记方式', h('select', { 'aria-label': '登记方式', value: form.mode, onChange: event => changeForm({ mode: event.target.value }) }, h('option', { value: 'manual' }, '按实际通知或已知日期登记'), h('option', { value: 'computed' }, '按已核对规则推算并复核'))),
          form.mode === 'manual' ? h('label', null, '到期日', h('input', { required: true, type: 'date', value: form.dueDate, onChange: event => changeForm({ dueDate: event.target.value }) })) : h(React.Fragment, null,
            h('label', null, '起算日', h('input', { required: true, type: 'date', value: form.computation.start, onChange: event => changeComputation({ start: event.target.value }) })),
            h('label', null, '规则复核适用时点', h('input', { required: true, type: 'date', value: form.computation.applicableOn, onChange: event => changeComputation({ applicableOn: event.target.value }) })),
            h('label', null, '规则名称', h('input', { required: true, value: form.computation.rule.name, onChange: event => changeRule({ name: event.target.value }) })),
            h('label', null, '期间数值', h('input', { required: true, type: 'number', min: 1, max: 100000, step: 1, value: form.computation.rule.n, onChange: event => changeRule({ n: event.target.value }) })),
            h('label', null, '计数单位', h('select', { 'aria-label': '计数单位', value: form.computation.rule.unit, onChange: event => changeRule({ unit: event.target.value }) }, h('option', { value: 'day' }, '自然日'), h('option', { value: 'work_day' }, '工作日'))),
            h('label', null, '起算方式', h('select', { 'aria-label': '起算方式', value: form.computation.rule.from, onChange: event => changeRule({ from: event.target.value }) }, h('option', { value: 'next' }, '次日起算（起算日不计入）'), h('option', { value: 'same' }, '当日起算（须有适用依据）'))),
            h('label', { className: 'wide' }, '具体期间依据（条文或通知）', h('input', { required: true, value: form.computation.rule.law, onChange: event => changeRule({ law: event.target.value }), placeholder: '填写规定该期间数值和起算方式的实际依据' })),
            h('label', { className: 'wide inline' }, h('input', { type: 'checkbox', checked: form.computation.rule.skip !== false, onChange: event => changeRule({ skip: event.target.checked }) }), '届满遇非工作日顺延（请核对适用规则）')),
          h('label', { className: 'wide' }, '登记说明', h('textarea', { value: form.description, onChange: event => changeForm({ description: event.target.value }, false), rows: 2 }))),
        form.mode === 'computed' && h(React.Fragment, null, button(busy ? '读取与计算中…' : '预览期间计算', previewPeriod, { disabled: busy }), preview && h(Calculation, { value: preview }),
          preview && h('label', { className: 'juscite-schedule-confirm' }, h('input', { type: 'checkbox', checked: confirmed, onChange: event => setConfirmed(event.target.checked) }), '我已核对规则、起算事实、适用时点和日历来源，确认用于本案。')),
        conflict && form.id && button('按当前记录重载表单', () => run(async () => edit((await request('/deadlines/item?id=' + encodeURIComponent(form.id))).deadline), '已重载，请重新核对')),
        h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || form.mode === 'computed' && (!preview || !confirmed) }, busy ? '保存中…' : '确认保存期限'), button('取消编辑', () => setForm(null), { disabled: busy }))),
      detail && h('article', { className: 'juscite-schedule-detail', 'aria-label': '期限详情' },
        h('header', { className: 'juscite-schedule-heading' }, h('h2', null, detail.deadline?.title || detail.legacyEvent?.title), button('收起详情', () => setDetail(null))),
        detail.deadline ? h(React.Fragment, null, h('p', null, `${detail.deadline.dueDate} · ${states[detail.deadline.status]} · ${nameOfCase(detail.deadline.caseId)} · ${detail.deadline.calculation ? '期间推算，经用户确认' : '人工登记，未自动认定法律依据'}`),
          detail.deadline.description && h('p', null, detail.deadline.description), actions(detail.deadline), h(Calculation, { value: detail.deadline.calculation }),
          h('details', null, h('summary', null, `修改与复核历史（${detail.history?.length || 0}）`), detail.history?.map((entry, index) => h('details', { key: index, className: 'juscite-schedule-history' }, h('summary', null, `${new Date(entry.at).toLocaleString()} · ${entry.kind} · ${entry.before?.dueDate || '未登记'} → ${entry.after.dueDate}`), h('p', null, `${states[entry.after.status]} · ${entry.after.title}`), h(Calculation, { value: entry.after.calculation })))))
          : h(React.Fragment, null, h('p', null, detail.note), h('p', null, '原日程时间：' + detail.legacyEvent.start), button('在日历查看原日程', () => { if (!onNavigateApplication || onNavigateApplication('hearing-calendar', { sourceId: detail.legacyEvent.id }) === false) setError('日历入口尚未就绪，历史日程保留不变') }))),
      h('div', { className: 'juscite-schedule-filters' },
        h('label', null, '状态筛选', h('select', { 'aria-label': '状态筛选', value: status, onChange: event => { pick(setStatus, event.target.value, status); if (event.target.value !== 'queued') setWindowMode('') } }, [['queued','未完成'],['done','已完成'],['cancelled','已取消'],['all','全部']].map(([value,label]) => h('option',{key:value,value},label)))),
        h('label', null, '期限窗口', h('select', { 'aria-label': '期限窗口', value: windowMode, onChange: event => { pick(setWindowMode,event.target.value,windowMode); if(event.target.value)setStatus('queued') } }, h('option',{value:''},'全部日期'),h('option',{value:'seven'},'临期（剩余0至7天）'),h('option',{value:'overdue'},'已逾期'))),
        h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: event => pick(setCaseId,event.target.value,caseId) }, h('option',{value:''},'全部案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title)))),
        h('label', null, '搜索期限', h('input', { value: query, onChange: event => pick(setQuery,event.target.value,query), placeholder:'标题或说明' })), button('刷新',()=>{void load()},{disabled:loading||busy})),
      h('div', { className: 'juscite-schedule-table-wrap', 'aria-busy': loading || busy }, loading ? h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取期限…') : data?.deadlines.length ? h('table',null,
        h('thead',null,h('tr',null,['期限 / 登记方式','到期 / 剩余','关联案件','状态','操作'].map(label=>h('th',{key:label},label)))),
        h('tbody',null,data.deadlines.map(deadline=>h('tr',{key:deadline.id,'data-deadline-id':deadline.id},
          h('td',{'data-label':'期限'},h('strong',null,deadline.title),h('small',null,deadline.calculation?'期间推算，经用户确认':'人工登记')),
          h('td',{'data-label':'到期 / 剩余',className:deadline.remainingDays<0?'error':''},deadline.dueDate,h('small',null,deadline.remainingDays===null?'—':deadline.remainingDays<0?`逾期 ${-deadline.remainingDays} 天`:deadline.remainingDays===0?'今天到期':`剩余 ${deadline.remainingDays} 天`)),
          h('td',{'data-label':'关联案件'},nameOfCase(deadline.caseId)),h('td',{'data-label':'状态'},states[deadline.status]),h('td',{'data-label':'操作'},actions(deadline)))))) : h('p',{className:'juscite-schedule-empty'},error?'列表暂不可读取，请刷新重试。':'当前没有符合条件的期限；可登记期限或调整筛选。')),
      h('footer',{className:'juscite-schedule-footer'},h('span',null,loading?'正在读取本页…':data?`共 ${data.total} 项 · 第 ${page} / ${pages} 页`:'未能读取列表'),h('div',{className:'juscite-schedule-actions'},button('上一页',()=>{setData(null);setLoading(true);setPage(page-1)},{disabled:loading||page<=1}),button('下一页',()=>{setData(null);setLoading(true);setPage(page+1)},{disabled:loading||page>=pages}))))
  }
  const css = `
    .juscite-schedule-page{max-width:1260px;padding:24px;color:var(--ds-text)}.juscite-schedule-heading{display:flex;justify-content:space-between;align-items:center;gap:14px}.juscite-schedule-heading h1{font-size:22px;margin:0}.juscite-schedule-heading h2{font-size:17px;margin:0}.juscite-schedule-page .muted{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-schedule-page .error{color:var(--ds-danger);font-size:13px}.juscite-schedule-page .notice{color:var(--ds-accent);font-size:13px}.juscite-schedule-button{font:inherit;cursor:pointer;padding:7px 10px;min-height:34px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card)}.juscite-schedule-button:disabled{opacity:.5;cursor:default}.juscite-schedule-button.primary{color:var(--ds-accent-foreground,#fff);background:var(--ds-accent);border-color:var(--ds-accent)}.juscite-schedule-button:hover:not(:disabled){background:var(--ds-surface-hover)}.juscite-schedule-button.primary:hover:not(:disabled){filter:brightness(.95);background:var(--ds-accent)}
    .juscite-schedule-editor,.juscite-schedule-detail{border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);padding:18px;margin:18px 0}.juscite-schedule-editor h2{font-size:17px;margin:0 0 16px}.juscite-schedule-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:880px}.juscite-schedule-grid label,.juscite-schedule-filters label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}.juscite-schedule-grid .wide{grid-column:1/-1}.juscite-schedule-grid label.inline{flex-direction:row;align-items:center}.juscite-schedule-page input,.juscite-schedule-page select,.juscite-schedule-page textarea{font:inherit;padding:8px 10px;min-height:36px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);max-width:100%}.juscite-schedule-page input[type=checkbox]{min-height:0}.juscite-schedule-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.juscite-schedule-confirm{display:flex;align-items:center;gap:8px;margin:14px 0;font-size:13px}.juscite-schedule-filters{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:20px 0 14px}.juscite-schedule-filters label{min-width:135px}.juscite-schedule-calculation{margin:16px 0;padding:14px;background:var(--ds-accent-soft);border-radius:6px;font-size:13px;line-height:1.7}.juscite-schedule-calculation h3{margin:0 0 10px;font-size:16px}.juscite-schedule-calculation p{margin:7px 0}.juscite-schedule-calculation small{display:block;color:var(--ds-text-muted)}.juscite-schedule-calculation a{color:var(--ds-accent)}.juscite-schedule-history{padding:10px 0;border-top:1px solid var(--ds-border)}.juscite-schedule-page summary{cursor:pointer;line-height:1.8;font-size:13px}
    .juscite-schedule-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-schedule-page table{border-collapse:collapse;width:100%;font-size:13px;min-width:760px}.juscite-schedule-page th,.juscite-schedule-page td{text-align:left;vertical-align:top;padding:13px 12px;border-bottom:1px solid var(--ds-border-muted)}.juscite-schedule-page th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-schedule-page tr:last-child td{border-bottom:0}.juscite-schedule-page td small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-schedule-page td .juscite-schedule-actions{margin:0;min-width:210px}.juscite-schedule-page td button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-schedule-empty{padding:28px 16px;text-align:center;color:var(--ds-text-muted);font-size:13px}.juscite-schedule-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--ds-text-muted);font-size:12px;padding-top:4px}.juscite-schedule-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
    @media(max-width:640px){.juscite-schedule-page{padding:16px}.juscite-schedule-heading{align-items:flex-start}.juscite-schedule-grid{grid-template-columns:1fr}.juscite-schedule-grid .wide{grid-column:auto}.juscite-schedule-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-schedule-filters label{min-width:0}.juscite-schedule-page table{min-width:0}.juscite-schedule-page thead{display:none}.juscite-schedule-page tr{display:block;border-bottom:1px solid var(--ds-border);padding:10px 12px}.juscite-schedule-page td{display:block;padding:5px 0;border:0}.juscite-schedule-page td:before{content:attr(data-label);display:inline-block;min-width:85px;font-size:11px;color:var(--ds-text-muted)}.juscite-schedule-page td small{display:inline-block;margin:0 0 0 8px}.juscite-schedule-page td .juscite-schedule-actions{min-width:0;margin-top:5px}}
  `
  return { name: 'juscite-schedule-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); return () => style.remove() })
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-deadlines', id: 'butler-deadlines', scope: 'application', category: 'deadlines', order: 5, label: '期限管理' }, props => h(DeadlinesPage, props))
  } }
} })
