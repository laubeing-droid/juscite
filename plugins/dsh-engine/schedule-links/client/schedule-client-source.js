/* The existing schedule owner presents reviewed deadlines and, subsequently, hearings. */
import React from 'react'
  const h = React.createElement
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
  const TRAY_ENABLED_STORAGE_KEY = 'juscite.schedule.trayEnabled'
  function readTrayEnabled() {
    try { return window.localStorage?.getItem(TRAY_ENABLED_STORAGE_KEY) !== 'false' } catch { return true }
  }
  function reportReminderTrayStatus(count, enabled) {
    const safeCount = Number.isInteger(count) && count > 0 ? count : 0
    const safeEnabled = Boolean(enabled)
    const sender = window.dsGui?.setReminderTrayStatus ?? window.juscite?.setReminderTrayStatus
    if (typeof sender === 'function') sender(safeCount, safeEnabled)
  }
  async function markSingleReminderDone(deliveryId) {
    if (!deliveryId) return null
    return await request('/reminders/done', { id: deliveryId })
  }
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
        `${calendar.country||'CN'} / ${calendar.region||'全国'} · ${calendar.year} 年 · ${calendar.version} · ${calendar.source.notice} `,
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
    const [trayEnabled, setTrayEnabled] = useState(() => readTrayEnabled())
    // P08-W02（A0423）：应用内摘要条（GET /reminders/summary）——'N 条未查看·M 个
    // 期限'；单条点击收敛该期限全部未查看投递并定位；'只看概览'不调 viewed。
    const [summary, setSummary] = useState(null)
    const [filters,setFilters]=useState({})
    const serial = useRef(0), nodeSerial = useRef(0), heading = useId()
    const nameOfCase = id => cases.find(row => row.id === id)?.title || (id ? '关联案件 · ' + id.slice(-6) : '未关联案件')
    async function load() {
      const sequence = ++serial.current; setLoading(true)
      try {
        const value = await request('/deadlines?' + new URLSearchParams({ ...filters, status, window: windowMode, caseId, q: query, page, pageSize: 20 }))
        if (serial.current === sequence) {
          setData(value); setError('')
          // P08-W02 (A0423) 为唯一未查看投递计数来源；未就绪时上报 0 且不闪
          const unviewed = Number.isInteger(value?.unviewedCount) ? value.unviewedCount : 0
          reportReminderTrayStatus(unviewed, trayEnabled)
        }
      }
      catch (failure) {
        if (serial.current === sequence) {
          setError(failure.message)
          if (failure.status === 401) reportReminderTrayStatus(0, false)
        }
      }
      finally { if (serial.current === sequence) setLoading(false) }
    }
    const toggleTrayEnabled = next => {
      const enabled = Boolean(next)
      setTrayEnabled(enabled)
      try { window.localStorage?.setItem(TRAY_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false') } catch {}
      const unviewed = Number.isInteger(data?.unviewedCount) ? data.unviewedCount : 0
      reportReminderTrayStatus(unviewed, enabled)
    }
    const open = async id => { const value = await request('/deadlines/item?id=' + encodeURIComponent(id)); setDetail(value); return value }
    const loadSummary = async () => { try { setSummary(await request('/reminders/summary')) } catch { setSummary(null) } }
    useEffect(() => { void loadSummary(); const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void loadSummary() }, 30000); return () => clearInterval(timer) }, [])
    const openReminderTarget = async entry => {
      // A0423：单条点击=收敛该期限全部未查看投递（POST /reminders/viewed）+定位该
      // 期限；定位失败仍保留已收敛结果。回执失败不伪报已读（未查看账保留）。
      try { await request('/reminders/viewed', { eventId: entry.deadlineId }) } catch (failure) { setError('已读回执未落账（保持未查看）：' + failure.message) }
      void loadSummary()
      if (!onNavigateApplication || onNavigateApplication('butler-deadlines', { sourceId: entry.deadlineId, ...(entry.caseId ? { caseId: entry.caseId } : {}) }) === false) {
        try { await open(entry.deadlineId) } catch (failure) { setError('期限定位未完成：' + failure.message) }
      }
    }
    useEffect(() => { void load(); const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 30000); return () => { clearInterval(timer); serial.current++ } }, [filters, status, windowMode, caseId, query, page])
    useEffect(() => { let active = true; request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then(value => { if (active) setCases(value.cases || []) }, failure => { if (active) setCaseError(failure.message) }); return () => { active = false } }, [])
    useEffect(() => {
      const sequence = ++nodeSerial.current; setNodes([])
      if (form?.caseId) caseRead(form.caseId).then(value => { if (nodeSerial.current === sequence) { setNodes(value.nodes || []); setCaseError('') } }, failure => { if (nodeSerial.current === sequence) setCaseError(failure.message) })
      return () => { nodeSerial.current++ }
    }, [form?.caseId])
    useEffect(() => {
      let active = true
      const target = navigationTarget
      // P07-W52：案件页『办案日程』入口经 navigateCaseLink 传 view=case-schedule + caseId，
      // 打开期限页内的办案日程子面（期限/庭期原 UI 不动）。
      if (target?.view === 'case-schedule') setTab('case-schedule')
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
    }, [navigationTarget?.sourceId, navigationTarget?.caseId, navigationTarget?.view])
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
      const value = await run(() => request('/deadlines/save', { id: form.id, expectedRevision: form.expectedRevision, title: form.title, description: form.description, type: form.type || undefined, assignee: form.assignee, assigneeName: form.assigneeName, candidate: form.candidate, sourceConfirmed: form.sourceConfirmed,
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
    // P08-W01：期限页内子页签（期限管理 / 定时任务）；两个 slot key 不变
    const [tab, setTab] = useState('deadlines')
    const deadlinesPanel = h('section', { className: 'juscite-schedule-page', 'aria-label': '期限管理' },
      h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '期限管理'), h('p', { className: 'muted' }, data ? `当前筛选 ${data.total} 项 · 日期由人工登记或复核确认` : loading ? '正在读取期限…' : '期限汇总暂不可用')), h('div', { className: 'juscite-schedule-actions' }, h('label', { className: 'juscite-schedule-tray-toggle' }, h('input', { type: 'checkbox', checked: trayEnabled, onChange: event => toggleTrayEnabled(event.target.checked) }), ' 托盘未读提示'), button('登记期限', () => edit(), { className: 'juscite-schedule-button primary', disabled: busy }))),
      error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
      summary && Number(summary.unviewedCount) > 0 && h('section', { className: 'juscite-schedule-detail', 'aria-label': '提醒摘要', role: 'status' },
        h('p', null, `${summary.unviewedCount} 条未查看 · ${summary.deadlineCount} 个期限`),
        h('div', { className: 'juscite-schedule-actions' },
          (summary.deadlines || []).map(entry => button(`${entry.title || entry.deadlineId}（${entry.count} 条未查看）`, () => { void openReminderTarget(entry) }, { key: entry.deadlineId, disabled: busy })),
          button('只看概览', () => { void loadSummary() }, { disabled: busy }))),
      h(ScanPanel,{cases,accept:row=>{
        const next=newDeadline({caseId:row.caseId,candidate:row,title:row.title,description:row.quote,mode:'computed'})
        setForm(next);setPreview(null);setConfirmed(false);setError('');setDetail(null)
      }}),
      detail?.deadline?.origin&&h('article',null,h('p',null,detail.deadline.stale?'来源已变化（stale），保留已登记日期，请人工核对':'已复读登记来源'),h(Evidence,{row:detail.deadline.origin})),
      h(Advanced,{filters,change:v=>pick(setFilters,v,filters),path:'/deadlines',params:{status,window:windowMode,caseId,q:query}}),
      caseError && h('p', { className: 'muted' }, '案件或节点清单暂不可读取：' + caseError),
      form && h('form', { className: 'juscite-schedule-editor', 'aria-labelledby': heading, onSubmit: save, onKeyDown: event => { if (event.key === 'Escape' && !busy) setForm(null) } },
        h('h2', { id: heading }, form.id ? '修改期限' : '登记期限'), h('div', { className: 'juscite-schedule-grid' },
          h(Field,{label:'承办标识',value:form.assignee||'',onChange:e=>changeForm({assignee:e.target.value},false)}),
          h(Field,{label:'承办显示名（自填，未验证）',value:form.assigneeName||'',onChange:e=>changeForm({assigneeName:e.target.value},false)}),
          h(Field,{label:'期限类型',value:form.type||'',onChange:e=>changeForm({type:e.target.value},false)}),
          form.candidate&&h(React.Fragment,null,h(Evidence,{row:form.candidate}),
            h('label',null,h('input',{type:'checkbox',required:true,checked:!!form.sourceConfirmed,onChange:e=>changeForm({sourceConfirmed:e.target.checked},false)}),'已核对来源、起算事件及期间，按下方实际依据预览')),
          h('label', { className: 'wide' }, '期限标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: event => changeForm({ title: event.target.value }, false) })),
          h('label', null, '关联案件', h('select', { 'aria-label': '关联案件', value: form.caseId, disabled:!!form.candidate||!!form.origin, onChange: event => changeForm({ caseId: event.target.value, nodeId: '' }) }, h('option', { value: '' }, '未关联案件'), cases.map(row => h('option', { key: row.id, value: row.id }, row.title)))),
          h('label', null, '程序节点', h('select', { 'aria-label': '程序节点', value: form.nodeId, disabled: !form.caseId, onChange: event => changeForm({ nodeId: event.target.value }) }, h('option', { value: '' }, '不关联节点'), nodes.map(node => h('option', { key: node.id, value: node.id }, node.name)))),
          h('label', { className: 'wide' }, '登记方式', h('select', { 'aria-label': '登记方式', value: form.mode, disabled:!!form.candidate, onChange: event => changeForm({ mode: event.target.value }) }, h('option', { value: 'manual' }, '按实际通知或已知日期登记'), h('option', { value: 'computed' }, '按已核对规则推算并复核'))),
          form.mode==='computed'&&h(React.Fragment,null,
            h(Field,{label:'国家代码',value:form.computation.country??'CN',onChange:e=>changeComputation({country:e.target.value.toUpperCase()})}),
            h(Field,{label:'地区代码（留空为全国）',value:form.computation.region||'',onChange:e=>changeComputation({region:e.target.value||null})})),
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
          h('td',{'data-label':'期限'},h('strong',null,deadline.title),h('small',null,[deadline.type,deadline.assignee,deadline.assigneeName].filter(Boolean).join(' · ')),h('small',null,deadline.calculation?'期间推算，经用户确认':'人工登记')),
          h('td',{'data-label':'到期 / 剩余',className:deadline.remainingDays<0?'error':''},deadline.dueDate,h('small',null,deadline.remainingDays===null?'—':deadline.remainingDays<0?`逾期 ${-deadline.remainingDays} 天`:deadline.remainingDays===0?'今天到期':`剩余 ${deadline.remainingDays} 天`)),
          h('td',{'data-label':'关联案件'},nameOfCase(deadline.caseId)),h('td',{'data-label':'状态'},states[deadline.status]),h('td',{'data-label':'操作'},actions(deadline)))))) : h('p',{className:'juscite-schedule-empty'},error?'列表暂不可读取，请刷新重试。':'当前没有符合条件的期限；可登记期限或调整筛选。')),
      h('footer',{className:'juscite-schedule-footer'},h('span',null,loading?'正在读取本页…':data?`共 ${data.total} 项 · 第 ${page} / ${pages} 页`:'未能读取列表'),h('div',{className:'juscite-schedule-actions'},button('上一页',()=>{setData(null);setLoading(true);setPage(page-1)},{disabled:loading||page<=1}),button('下一页',()=>{setData(null);setLoading(true);setPage(page+1)},{disabled:loading||page>=pages}))))
    return h(React.Fragment, null,
      h('div', { className: 'juscite-calendar-tabs', role: 'tablist', 'aria-label': '期限与定时任务' },
        button('期限管理', () => setTab('deadlines'), { role: 'tab', 'aria-selected': tab === 'deadlines' }),
        button('办案日程', () => setTab('case-schedule'), { role: 'tab', 'aria-selected': tab === 'case-schedule' }),
        button('定时任务', () => setTab('jobs'), { role: 'tab', 'aria-selected': tab === 'jobs' })),
      tab === 'jobs' ? h(ScheduledJobsTab, {}) : tab === 'case-schedule' ? h(CaseScheduleTab, { caseId, cases, nameOfCase, onNavigateApplication, setCaseId }) : deadlinesPanel)
  }
  const hearingStates={planned:'计划中',confirmed:'已确认',held:'已开庭',rescheduled:'已改期',cancelled:'已取消'}
  const transitions={planned:['confirmed','rescheduled','cancelled'],confirmed:['held','rescheduled','cancelled'],held:['confirmed'],rescheduled:['planned','confirmed','cancelled'],cancelled:['planned']}
  const dateOf=date=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date)
  const shiftDay=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)
  const blankHearing=values=>({caseId:'',type:'开庭',date:'',time:'',court:'',courtroom:'',chiefJudge:'',judge:'',clerk:'',notes:'',...values})
  const factsChanged=()=>window.dispatchEvent(new Event('juscite-business-facts-changed'))
  function Field({label,...props}){return h('label',null,label,h('input',props))}
  function CalendarModal({title,close,children}){
    const panel=useRef(null),[full,setFull]=useState(false)
    useEffect(()=>{const before=document.activeElement,overflow=document.body.style.overflow;document.body.style.overflow='hidden';panel.current?.querySelector('input,button,select')?.focus();return()=>{document.body.style.overflow=overflow;if(before?.isConnected)before.focus()}},[])
    return h('div',{className:'juscite-calendar-overlay',onKeyDown:event=>{if(event.key==='Escape'){event.preventDefault();close()}if(event.key==='Tab'){const nodes=[...panel.current.querySelectorAll('input:not([disabled]),button:not([disabled]),select:not([disabled]),textarea:not([disabled])')],next=event.shiftKey&&document.activeElement===nodes[0]?nodes.at(-1):!event.shiftKey&&document.activeElement===nodes.at(-1)?nodes[0]:null;if(next){event.preventDefault();next.focus()}}}},h('section',{ref:panel,role:'dialog','aria-modal':true,'aria-label':title,className:'juscite-calendar-modal'+(full?' fullscreen':'')},h('header',{className:'juscite-schedule-heading'},h('h2',null,title),h('div',{className:'juscite-schedule-actions'},button(full?'退出全屏':'全屏编辑',()=>setFull(!full)),button('关闭',close))),children))
  }
  // P13-W175（K0377）：人工改期小表单——按当前来源键提交 /hearings/override；
  // 来源键不符（抽取已刷新）时服务端具名 hearing_override_conflict，原文显示。
  function RescheduleModal({initial,save,close,busy,error}){
    const [value,setValue]=useState(initial)
    const set=(key,next)=>setValue(previous=>({...previous,[key]:next}))
    return h(CalendarModal,{title:'人工改期 · '+((value.hearing.caseTitle||'未关联案件')+' · '+(value.hearing.type||'庭期')),close:()=>{if(!busy)close()}},h('form',{onSubmit:event=>{event.preventDefault();save(value)}},h('p',{className:'muted'},'人工日期仅在本机生效：抽取刷新后不被覆盖，可随时恢复抽取源值。以法院通知为准。'),
      h('div',{className:'juscite-schedule-grid'},h(Field,{label:'人工日期',type:'date',required:true,value:value.date,onChange:event=>set('date',event.target.value)}),h(Field,{label:'时间（北京时间，可沿用原时刻）',type:'time',required:true,value:value.time,onChange:event=>set('time',event.target.value)})),
      error&&h('p',{role:'alert',className:'error'},error),
      h('div',{className:'juscite-schedule-actions'},h('button',{type:'submit',className:'juscite-schedule-button primary',disabled:busy},busy?'保存中…':'确认人工改期'),button('取消',close,{disabled:busy}))))
  }
  function HearingEditor({initial,cases,save,close,busy,error}){
    const [value,setValue]=useState(initial),[query,setQuery]=useState('')
    const [review,reviewed]=useState(null),[note,explain]=useState(''),[override,approve]=useState(false),[issue,warn]=useState(''),[located,locate]=useState(null)
    const sequence=useRef(0)
    const set=(key,next)=>{sequence.current++;reviewed(null);approve(false);explain('');setValue(previous=>({...previous,[key]:next,...(previous.externalId&&key!=='courtNoticeConfirmed'?{courtNoticeConfirmed:false}:{})}))}
    const submit=async event=>{
      event.preventDefault()
      const seq=++sequence.current
      warn('')
      try{
        const input={...value,estimatedMinutes:value.estimatedMinutes?Number(value.estimatedMinutes):null}
        const result=await request('/conflicts',{date:value.date,time:value.time,assignee:value.assignee,actualEnd:value.actualEnd,estimatedMinutes:input.estimatedMinutes,excludeId:value.id})
        if(seq!==sequence.current)return
        if(result.incomplete||result.items.length){
          if(!override||!note.trim()||JSON.stringify(result)!==JSON.stringify(review)){reviewed(result);approve(false);return}
        }
        save({...input,reviewedConflicts:result.items,conflictNote:note})
      }catch(e){warn(e.message)}
    }
    useEffect(()=>()=>{sequence.current++},[])
    return h(CalendarModal,{title:value.id?'编辑传票庭期':'新增开庭（传票录入）',close:()=>{if(!busy)close()}},h('form',{onSubmit:submit},h('p',{className:'muted'},'请核对法院通知后登记。日期或时间改变后标为「已改期」，须按实际事实重新确认。'),h('div',{className:'juscite-schedule-grid'},
      h(Field,{label:'搜索关联案件',value:query,onChange:event=>setQuery(event.target.value),placeholder:'案号、案件名或当事人'}),h('label',null,'关联案件',h('select',{'aria-label':'关联案件',value:value.caseId,onChange:event=>set('caseId',event.target.value)},h('option',{value:''},'未关联案件（按新建处理）'),cases.filter(row=>row.id===value.caseId||!query||[row.title,row.caseNo,row.party].filter(Boolean).some(text=>text.includes(query))).map(row=>h('option',{key:row.id,value:row.id},[row.caseNo,row.title,row.party].filter(Boolean).join(' · '))))),
      h('label',null,'庭期类型',h('select',{'aria-label':'庭期类型',value:value.type,onChange:event=>set('type',event.target.value)},['开庭','谈话','宣判','庭前会议'].map(type=>h('option',{key:type},type)))),
      h(Field,{label:'日期',type:'date',required:true,value:value.date,onChange:event=>set('date',event.target.value)}),h(Field,{label:'时间（北京时间）',type:'time',required:true,value:value.time,onChange:event=>set('time',event.target.value)}),
      h(Field,{label:'承办标识',value:value.assignee||'',onChange:e=>set('assignee',e.target.value)}),
      h(Field,{label:'承办显示名（自填，未验证）',value:value.assigneeName||'',onChange:e=>set('assigneeName',e.target.value)}),
      h(Field,{label:'实际结束（北京时间）',type:'datetime-local',value:value.actualEnd||'',onChange:e=>set('actualEnd',e.target.value)}),
      h(Field,{label:'预计分钟数',type:'number',min:1,max:10080,disabled:!!value.actualEnd,value:value.estimatedMinutes??'',onChange:e=>set('estimatedMinutes',e.target.value)}),
      review&&h('section',{className:'wide'},h('strong',null,review.incomplete?'结束时间不明确，覆盖不足，请人工核对':'发现排期冲突'),
        review.items.map(v=>h('details',{key:v.eventId},h('summary',null,v.title+' · '+v.start+' · '+v.coverage),
          h('p',null,(v.caseId||'未关联案件')+' / '+v.eventId+' · 版本 '+v.revision+' · '+(v.end||'结束未明')),
          v.kind==='hearing'&&button('查看冲突庭期',async()=>{try{locate((await request('/hearings/item?id='+encodeURIComponent(v.eventId))).hearing)}catch(e){warn(e.message)}}),
          located?.id===v.eventId&&h('p',null,[located.caseNo,located.court,located.courtroom,located.time,located.notes].join(' · ')))),
        h(Field,{label:'仍要登记的原因',required:true,value:note,onChange:e=>explain(e.target.value)}),
        h('label',null,h('input',{type:'checkbox',required:true,checked:override,onChange:e=>approve(e.target.checked)}),'已核对，仍要登记')),
      issue&&h('p',{role:'alert'},issue),
      ...[['court','承办法院'],['courtroom','法庭 / 房间'],['chiefJudge','审判长'],['judge','承办法官'],['clerk','书记员']].map(([key,label])=>h(Field,{key,label,value:value[key],onChange:event=>set(key,event.target.value)})),h('label',{className:'wide'},'备注',h('textarea',{rows:3,value:value.notes,onChange:event=>set('notes',event.target.value)}))),value.externalId&&h(React.Fragment,null,h('p',{className:'muted'},'以下外部提示尚未核对；请以法院通知复核每项内容。'),h('label',null,'核对后的庭期状态',h('select',{'aria-label':'核对后的庭期状态',value:value.confirmedState||'planned',onChange:event=>set('confirmedState',event.target.value)},Object.entries(hearingStates).map(([key,label])=>h('option',{key,value:key},label)))),h('label',{className:'juscite-schedule-confirm'},h('input',{type:'checkbox',checked:value.courtNoticeConfirmed===true,onChange:event=>set('courtNoticeConfirmed',event.target.checked)}),'我已核对法院通知并确认本次登记')),error&&h('p',{role:'alert',className:'error'},error),h('div',{className:'juscite-schedule-actions'},h('button',{type:'submit',className:'juscite-schedule-button primary',disabled:busy||value.externalId&&!value.courtNoticeConfirmed},busy?'保存中…':'保存庭期'),button('取消编辑',close,{disabled:busy}))))
  }
  function CalendarConnections({close}){
    const blank=()=>({kind:'ics',name:'',url:'',username:'',password:''}),[form,setForm]=useState(blank),[visible,setVisible]=useState(false),[rows,setRows]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState(null),[deleting,setDeleting]=useState(null)
    const refresh=async()=>{const value=await request('/calendars/status');setRows(value.connections)}
    const run=async(work,message)=>{setBusy(true);setError('');setNotice('');try{await work();await refresh();if(message)setNotice(message)}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    useEffect(()=>{void run(async()=>{},'')},[])
    const field=(key,value)=>setForm(previous=>({...previous,[key]:value}))
    const select=(id,calendarId,key,value)=>setRows(previous=>previous.map(row=>row.id===id?{...row,calendars:row.calendars.map(calendar=>({...calendar,...(calendar.id===calendarId?{[key]:value,...(key==='selected'&&!value?{defaultWrite:false}:{})}:key==='defaultWrite'&&value?{defaultWrite:false}:{})}))}:row))
    return h(CalendarModal,{title:'连接外部日历',close:()=>{if(!busy)close()}},h('p',{className:'muted'},'私有链接和应用密码仅存本机保险库，不随业务备份导出。使用密码必须采用 HTTPS。日历导入不会自动建立开庭或法定期限，请核对法院通知。飞书、钉钉可先导出 ICS 文件再导入。'),
      h('form',{className:'juscite-schedule-grid',onSubmit:event=>{event.preventDefault();void run(async()=>{await request('/calendars/connect',form);setForm(blank())},'连接已保存，请选择日历并同步')}},h('label',null,'接入方式',h('select',{'aria-label':'接入方式',value:form.kind,onChange:event=>field('kind',event.target.value)},h('option',{value:'ics'},'日历订阅链接（ICS，只读）'),h('option',{value:'caldav'},'CalDAV 账户'),h('option',{value:'google'},'Google 日历（经已连接的 Google Workspace）'),h('option',{value:'feishu-cli'},'飞书 CLI'))),
        ...[['name','显示名称','text',true],['url','日历链接 / 账户或集合地址','url',true],['username','用户名（可留空）','text',false],['password','应用专用密码 / 授权码（可留空）',visible?'text':'password',false]].map(([key,label,type,required])=>h(Field,{key,label,type,required,value:form[key],autoComplete:key==='password'?'new-password':'off',onChange:event=>field(key,event.target.value)})),h('label',{className:'inline'},h('input',{type:'checkbox',checked:visible,onChange:event=>setVisible(event.target.checked)}),'显示本次填写的密码'),h('button',{type:'submit',className:'juscite-schedule-button primary',disabled:busy},busy?'正在处理…':'保存并发现日历')),
      error&&h('p',{role:'alert',className:'error'},error),notice&&h('p',{role:'status',className:'notice'},notice),rows.map(row=>h('article',{key:row.id,className:'juscite-schedule-detail','aria-label':row.name},h('h3',null,row.name+' · '+(row.kind==='ics'?'ICS只读订阅':'CalDAV账户')),h('p',{className:'muted'},row.lastSync?'上次同步返回：'+new Date(row.lastSync).toLocaleString():'尚未同步'),row.calendars.map(calendar=>h('div',{key:calendar.id,className:'juscite-calendar-connection-row'},h('label',null,h('input',{type:'checkbox',checked:calendar.selected,onChange:event=>select(row.id,calendar.id,'selected',event.target.checked)}),'接入 '+calendar.name),row.kind==='caldav'&&h('label',null,h('input',{type:'checkbox',checked:calendar.defaultWrite,disabled:!calendar.selected,onChange:event=>select(row.id,calendar.id,'defaultWrite',event.target.checked)}),'默认写入日历（同步本机庭期）'))),
        h('div',{className:'juscite-schedule-actions'},button('保存接入选择',()=>{void run(()=>request('/calendars/select',{id:row.id,selectedIds:row.calendars.filter(item=>item.selected).map(item=>item.id),defaultId:row.calendars.find(item=>item.defaultWrite)?.id||null}),'接入选择已保存')},{disabled:busy}),button('立即同步',()=>{void run(async()=>{const value=await request('/calendars/sync',{id:row.id});setResult(value);factsChanged()},'同步已返回，请查看实际结果')},{disabled:busy}),button('断开连接',()=>setDeleting(row.id),{disabled:busy})),
        deleting===row.id&&h('div',{role:'alertdialog','aria-label':'断开日历确认'},h('p',null,'断开将删除此连接和它的外部日程投影，本机庭期保留。'),button('保留连接',()=>setDeleting(null)),button('确认断开',()=>{void run(async()=>{await request('/calendars/disconnect',{id:row.id});setDeleting(null);factsChanged()},'已断开连接，本机庭期保留')},{disabled:busy})))),
      result&&h('section',{'aria-label':'同步结果'},h('h3',null,result.skipped?'未选择接入日历，未进行联网同步':result.complete?'本轮同步完成':'存在冲突，未覆盖冲突庭期'),h('p',null,`外部导入 ${result.imported??result.created??0} 项 · 推送 ${result.pushed||0} 项 · 回写 ${result.pulled||0} 项`),result.conflicts?.length>0&&h('ul',null,result.conflicts.map(item=>h('li',{key:item.id},item.id+' · '+({both_changed:'本机与远端均有修改，保留双方内容',remote_changed_during_write:'写入前远端再次修改，未覆盖',remote_deleted_local_changed:'远端删除而本机有修改，未自动取消',etag_unavailable:'远端缺少并发版本，未强行写入',no_synchronization_baseline:'缺少可核对的同步基线，请核对两端记录'}[item.reason]||'需要人工核对'))))),
      h('section',{'aria-label':'只读 ICS 订阅与本地导入',style:{marginTop:12,borderTop:'1px solid var(--ds-border)',paddingTop:10}},
        h('h3',null,'对外只读 ICS 订阅'),
        h('p',{className:'muted'},'应用关闭时订阅源离线，不提供云端常驻。重签后旧链接立即失效。远端改动将通知参与者（sendUpdates=all），同步前请核对计划预览。'),
        h('div',{className:'juscite-schedule-actions'},
          button('签发订阅',()=>{void run(async()=>{const f=await request('/calendar-feed/issue',{scope:'all'});setNotice('订阅路径（仅显示一次）：'+f.path)},'')},{disabled:busy}),
          button('重签订阅',()=>{void run(async()=>{const f=await request('/calendar-feed/rotate',{scope:'all'});setNotice('旧链接已失效；新订阅路径（仅显示一次）：'+f.path)},'')},{disabled:busy}))))
  }
  function HearingCalendarPage({navigationTarget,onNavigateApplication}={}){
    const [now,setNow]=useState(Date.now()),today=dateOf(new Date(now)),[month,setMonth]=useState(today.slice(0,7)),[selected,setSelected]=useState(today),[view,setView]=useState('month')
    const [data,setData]=useState(null),[listing,setListing]=useState(null),[status,setStatus]=useState('all'),[query,setQuery]=useState(''),[sort,setSort]=useState('start'),[direction,setDirection]=useState('asc'),[page,setPage]=useState(1)
    const [form,setForm]=useState(null),[detail,setDetail]=useState(null),[connections,setConnections]=useState(false),[cases,setCases]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true)
    const [filters,setFilters]=useState({})
    // P13-W175（K0377）：派生庭期人工覆盖——id→{sourceKey,manualDate,manualDeleted}
    // 映射（GET /hearings/overrides 全量键）；改期/标记删除/恢复源值后刷新不被重抽
    // 覆盖；行按映射贴「人工」徽标。reschedule=改期小表单（hearing+date+time）。
    const [overrides,setOverrides]=useState({}),[reschedule,setReschedule]=useState(null)
    const loadOverrides=async()=>{try{const value=await request('/hearings/overrides');setOverrides(Object.fromEntries((value.items||[]).map(row=>[row.id,row])))}catch{setOverrides({})}}
    const calendarSerial=useRef(0),listSerial=useRef(0),file=useRef(null),first=month+'-01',from=shiftDay(first,-new Date(first+'T12:00:00Z').getUTCDay()),last=shiftDay(from,41),to=last>shiftDay(selected,6)?last:shiftDay(selected,6)
    async function loadCalendar(){const seq=++calendarSerial.current;setLoading(true);try{const value=await request('/calendar?'+new URLSearchParams({from,to,selected}));if(seq===calendarSerial.current){setData(value);setError('')}}catch(failure){if(seq===calendarSerial.current){setData(null);setError(failure.message)}}finally{if(seq===calendarSerial.current)setLoading(false)}}
    async function loadList(){const seq=++listSerial.current;try{const value=await request('/hearings?'+new URLSearchParams({...filters,status,q:query,sort,direction,page,pageSize:20}));if(seq===listSerial.current)setListing(value)}catch(failure){if(seq===listSerial.current){setListing(null);setError(failure.message)}}}
    useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[])
    useEffect(()=>{void loadCalendar();return()=>{calendarSerial.current++}},[month,selected])
    useEffect(()=>{void loadList();void loadOverrides();return()=>{listSerial.current++}},[filters,status,query,sort,direction,page])
    useEffect(()=>{const refresh=()=>{void loadCalendar();void loadList();void loadOverrides()};window.addEventListener('juscite-business-facts-changed',refresh);const timer=setInterval(()=>{if(document.visibilityState!=='hidden')refresh()},30000);return()=>{window.removeEventListener('juscite-business-facts-changed',refresh);clearInterval(timer)}},[month,selected,filters,status,query,sort,direction,page])
    useEffect(()=>{let live=true;request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases',undefined,true).then(value=>{if(live)setCases(value.cases||[])},failure=>{if(live)setError('案件列表不可读取：'+failure.message)});return()=>{live=false}},[])
    const choose=date=>{if(date!==selected||date.slice(0,7)!==month)setData(null);setSelected(date);setMonth(date.slice(0,7))}
    const navigate=(key,target)=>{if(!onNavigateApplication||onNavigateApplication(key,target)===false)setError('来源页面暂不可用，记录保留不变')}
    const run=async(work,message)=>{setBusy(true);setError('');setNotice('');try{await work();if(message)setNotice(message)}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const open=hearing=>{setForm(blankHearing({date:selected,...hearing,expectedRevision:hearing?.revision}));setError('');setNotice('')}
    const show=id=>run(async()=>{const value=await request('/hearings/item?id='+encodeURIComponent(id));setDetail(value);choose(value.hearing.date)},'')
    const save=value=>{void run(async()=>{const result=await request('/hearings/save',value);setForm(null);choose(result.hearing.date);setDetail(await request('/hearings/item?id='+encodeURIComponent(result.hearing.id)));factsChanged();setNotice(result.preserved?'该UID已有庭期，已保留原记录；请查看原记录复核，不会重复登记。':'庭期已保存；以已核对的法院通知为准')},'')}
    const changeState=(hearing,next)=>{void run(async()=>{await request('/hearings/state',{id:hearing.id,status:next,expectedRevision:hearing.revision});setDetail(await request('/hearings/item?id='+encodeURIComponent(hearing.id)));factsChanged()},'庭期状态已更新')}
    useEffect(()=>{let live=true;const target=navigationTarget;if(target?.sourceId)void(async()=>{try{let value;try{value=await request('/hearings/item?'+new URLSearchParams({id:target.sourceId,...(target.caseId?{caseId:target.caseId}:{})}))}catch(failure){if(failure.status!==404)throw failure;const old=await request('/deadlines/item?id='+encodeURIComponent(target.sourceId));if(!old.legacyEvent||target.caseId)throw failure;value=old}if(live){setDetail(value);choose(value.hearing?.date||value.legacyEvent.start.slice(0,10));setError('')}}catch(failure){if(live)setError(failure.message)}})();return()=>{live=false}},[navigationTarget?.sourceId,navigationTarget?.caseId])
    const move=n=>{const date=new Date(month+'-15T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+n);choose(date.toISOString().slice(0,7)+'-01');setData(null)}
    const keyDay=(event,date)=>{const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-new Date(date+'T12:00:00Z').getUTCDay(),End:6-new Date(date+'T12:00:00Z').getUTCDay()}[event.key];if(offset===undefined)return;event.preventDefault();const next=shiftDay(date,offset);choose(next);requestAnimationFrame(()=>document.querySelector('[data-calendar-date="'+next+'"]')?.focus())}
    // P13-W175（K0377）：人工覆盖动作组——改期…（弹人工日期表单）/标记删除/
    // 恢复源值；expectedSourceKey 取 overrides 映射当前键，键不符时服务端具名
    // hearing_override_conflict（零写入），客户端展示原文并提示刷新。
    const overrideRun=(work,message)=>run(async()=>{await work();await loadOverrides();factsChanged()},message)
    const overrideKeys=id=>overrides[id]||null
    const overrideActions=hearing=>{
      const current=overrideKeys(hearing.id)
      return [
        button('改期…',()=>{if(!current){setError('来源键未就绪，请刷新后再改期');return}setReschedule({hearing,date:(current.manualDate&&!current.manualDate.includes('T')?current.manualDate:hearing.date),time:current.manualDate&&current.manualDate.includes('T')?current.manualDate.slice(11,16):hearing.time})},{disabled:busy||!current}),
        !current?.manualDeleted&&button('标记删除',()=>{if(!current){setError('来源键未就绪，请刷新后再操作');return}void overrideRun(()=>request('/hearings/override',{id:hearing.id,manualDeleted:true,expectedSourceKey:current.sourceKey}),'已标记删除；抽取刷新后不会被覆盖，恢复源值可回退。')},{disabled:busy||!current}),
        current&&(current.manualDate||current.manualDeleted)&&button('恢复源值',()=>{void overrideRun(()=>request('/hearings/clear-override',{id:hearing.id}),'已恢复抽取源值；人工标记已清除。')},{disabled:busy}),
      ]
    }
    const saveReschedule=value=>{void overrideRun(async()=>{await request('/hearings/override',{id:value.hearing.id,manualDate:value.date+'T'+value.time,expectedSourceKey:overrideKeys(value.hearing.id)?.sourceKey});setReschedule(null)},'已按人工日期覆盖；抽取刷新后不会被覆盖，恢复源值可回退。')}
    const actions=hearing=>h('div',{className:'juscite-schedule-actions'},button('详情',()=>{void show(hearing.id)}),button('编辑',()=>open(hearing),{disabled:busy}),...transitions[hearing.status].map(next=>button(hearingStates[next],()=>changeState(hearing,next),{key:next,disabled:busy})),...overrideActions(hearing),hearing.caseId&&button('关联案件',()=>navigate('juscite-cases-workbench',{caseId:hearing.caseId})))
    const other=[...(data?.tasks||[]),...(data?.deadlines||[]),...(data?.external||[]),...(data?.events||[])],items=date=>[...(data?.hearings||[]).filter(row=>row.date===date),...other.filter(row=>row.date===date)]
    const itemView=(item,key)=>h('article',{key:key||item.occurrenceId||item.id,className:'juscite-calendar-item','data-calendar-item':item.id},h('strong',null,item.title),h('p',null,item.kind==='hearing'?`${item.time} · ${hearingStates[item.status]} · ${item.court} ${item.courtroom}`:item.kind==='todo'?'待办 · 只读来源':item.kind==='deadline'?'期限 · 只读来源':item.kind==='external'?`外部日程 ${item.time||'全天'} · 尚未核对法院通知`:'历史日程 · 未认定法律性质'),
      item.kind==='hearing'?button('查看庭期',()=>{void show(item.id)}):['todo','deadline'].includes(item.kind)?button('查看来源',()=>navigate(item.kind==='todo'?'butler-tasks':'butler-deadlines',{sourceId:item.id,caseId:item.caseId||null})):button('核对通知后登记庭期',()=>open({date:item.date,time:item.time||'',notes:item.description||'',...(item.kind==='external'?{...item.registrationHint,externalId:item.id,externalRevision:item.revision,courtNoticeConfirmed:false}:{notes:'参考历史日程：'+item.title+'。请核对法院通知后登记。'})})))
    const countdown=hearing=>{if(!['planned','confirmed'].includes(hearing.status))return'—';const seconds=Math.ceil((Date.parse(hearing.start)-now)/1000),n=Math.abs(seconds);return(seconds<0?'已过 ':'剩余 ')+Math.floor(n/86400)+'天 '+Math.floor(n%86400/3600)+'时 '+Math.floor(n%3600/60)+'分 '+n%60+'秒'}
    const sortButton=(key,label)=>button(label+(key===sort?(direction==='asc'?' ↑':' ↓'):' ⇅'),()=>{setSort(key);setDirection(key===sort&&direction==='asc'?'desc':'asc');setPage(1);setListing(null)},{className:'juscite-calendar-sort'})
    const importFile=async event=>{const selectedFile=event.target.files?.[0];event.target.value='';if(!selectedFile)return;await run(async()=>{if(selectedFile.size>2*1024*1024)throw Error('ICS文件不能超过2MiB');let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await selectedFile.arrayBuffer()).replace(/^\uFEFF/,'')}catch{throw Error('ICS文件须为有效UTF-8编码，请重新导出后导入')}const value=await request('/ics/import',{text});factsChanged();setNotice(`已导入外部日程：新增 ${value.created} 项，更新 ${value.updated} 项；未自动建立开庭或法定期限。`)},'')}
    const exportFile=()=>{void run(async()=>{const value=await request('/ics/export'),url=URL.createObjectURL(new Blob([value.text],{type:value.contentType})),anchor=document.createElement('a');anchor.href=url;anchor.download=value.fileName;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000)},'日历文件已生成，请查看下载位置')}
    const culture=data?.culture,summary=data?.summary||listing?.summary,dates=Array.from({length:42},(_,i)=>shiftDay(from,i)),pages=Math.max(1,Math.ceil((listing?.total||0)/20))
    const problems=data?[data.sourceStatus.todo!=='available'?'待办来源暂不可用，未按空清单展示':'',data.issues.length?'部分外部重复或时区日程未完整展开，请核对原日历':'',...data.calendars.filter(row=>!row.available).map(row=>row.year+'年节假日尚未纳入，未推测休班')].filter(Boolean):[]
    const grid=h('div',{role:'grid','aria-label':'开庭月历','aria-busy':loading,className:'juscite-calendar-grid'},h('div',{role:'row',className:'juscite-calendar-week'},['日','一','二','三','四','五','六'].map(day=>h('span',{role:'columnheader',key:day},day))),...Array.from({length:6},(_,week)=>h('div',{role:'row',key:week,className:'juscite-calendar-week'},...dates.slice(week*7,week*7+7).map(date=>{const day=data?.days.find(row=>row.date===date),pack=data?.calendars.find(row=>row.year===Number(date.slice(0,4))),holiday=pack?.holidays?.find(row=>row.date===date),makeup=pack?.makeup?.find(row=>row.date===date),counts={};for(const item of items(date)){const label={hearing:'庭期',todo:'待办',deadline:'期限',external:'外部',event:'日程'}[item.kind];counts[label]=(counts[label]||0)+1}return h('button',{type:'button',role:'gridcell',key:date,'data-calendar-date':date,'aria-label':date+' '+(day?.lunar.monthText||'')+(day?.lunar.dayText||'')+(holiday?' 休 '+holiday.name:makeup?' 班 '+makeup.name:''),'aria-selected':selected===date,'aria-current':date===today?'date':undefined,tabIndex:selected===date?0:-1,className:'juscite-calendar-day'+(date.slice(0,7)!==month?' outside':''),onClick:()=>choose(date),onKeyDown:event=>keyDay(event,date)},h('span',{className:'juscite-calendar-date'},Number(date.slice(8)),holiday?h('em',{className:'holiday',title:holiday.name},'休'):makeup?h('em',{className:'makeup',title:makeup.name},'班'):null),h('small',null,day?(day.lunar.day===1?day.lunar.monthText:day.lunar.dayText):loading?'历法读取中':'—'),h('span',{className:'juscite-calendar-badges'},Object.entries(counts).map(([label,n])=>h('i',{key:label},label+' '+n))))}))))
    const monthView=h('div',{className:'juscite-calendar-layout'},h('div',null,h('nav',{className:'juscite-calendar-monthnav','aria-label':'月份导航'},button('‹',()=>move(-1),{'aria-label':'上个月'}),h('h2',null,month.slice(0,4)+'年'+Number(month.slice(5))+'月'),button('›',()=>move(1),{'aria-label':'下个月'}),button('回到今天',()=>choose(today))),grid,h('p',{className:'muted'},'休＝年度公告放假日；班＝年度公告调休上班日。外部日程须核对法院通知。'),h('details',{className:'muted'},h('summary',null,'年度休班来源'),data?.calendars.map(pack=>h('p',{key:pack.year},pack.available?h(React.Fragment,null,pack.year+'年 · '+pack.calendar_version+' · ',h('a',{href:pack.source.url,target:'_blank',rel:'noreferrer'},pack.source.notice),h('small',null,pack.source.note)):pack.year+'年安排尚未纳入')))),
      h('aside',{className:'juscite-calendar-daypanel','aria-label':'当日事项'},h('header',{className:'juscite-schedule-heading'},h('h2',null,selected+' '+new Date(selected+'T12:00:00Z').toLocaleDateString('zh-CN',{weekday:'long',timeZone:'UTC'})),button('+',()=>open(),{'aria-label':'为所选日新增开庭'})),loading?h('p',{role:'status'},'正在读取当日事项…'):!data?h('p',null,'当日事项暂不可读取'):items(selected).length?items(selected).map(item=>itemView(item)):h('p',{className:'muted'},'当日无事项')))
    const listView=h('section',{'aria-label':'排期列表'},h(Advanced,{filters,change:v=>{setFilters(v);setPage(1);setListing(null)},path:'/hearings',params:{status,q:query,sort,direction}}),h('label',{className:'juscite-calendar-search'},'搜索案号 / 当事人 / 法庭 / 审判长',h('input',{value:query,onChange:event=>{setQuery(event.target.value);setPage(1);setListing(null)}})),h('div',{role:'tablist','aria-label':'庭期状态',className:'juscite-calendar-tabs'},[['all','全部'],...Object.entries(hearingStates)].map(([key,label])=>button(label,()=>{if(status!==key||page!==1){setStatus(key);setPage(1);setListing(null)}},{key,role:'tab','aria-selected':status===key}))),
      h('div',{className:'juscite-schedule-table-wrap'},!listing?h('p',{role:'status',className:'juscite-schedule-empty'},error?'排期暂不可读取，请刷新重试。':'正在读取排期…'):!listing.hearings.length?h('p',{className:'juscite-schedule-empty'},'暂无开庭记录——点击右上角「新增开庭」录入传票信息'):h('table',null,h('thead',null,h('tr',null,[['start','开庭时间'],['type','类型'],['case','案件'],['court','承办法院'],['courtroom','法庭'],['chiefJudge','审判长'],['status','状态'],['countdown','倒计时'],['actions','操作']].map(([key,label])=>h('th',{key},sortButton(key,label))))),h('tbody',null,listing.hearings.map(row=>h('tr',{key:row.id,'data-hearing-id':row.id},h('td',{'data-label':'开庭时间'},row.date,h('small',null,row.time)),h('td',{'data-label':'类型'},row.type),h('td',{'data-label':'案件'},row.caseTitle||'未关联案件',h('small',null,row.caseNo)),h('td',{'data-label':'承办法院'},row.court||'未登记'),h('td',{'data-label':'法庭'},row.courtroom||'未登记'),h('td',{'data-label':'审判长'},row.chiefJudge||'未登记'),h('td',{'data-label':'状态'},hearingStates[row.status],overrides[row.id]?.manualDeleted?h('small',null,'人工删除'):overrides[row.id]?.manualDate?h('small',null,'人工 '+overrides[row.id].manualDate.replace('T',' ')):null),h('td',{'data-label':'倒计时'},countdown(row)),h('td',{'data-label':'操作'},actions(row))))))),
      h('footer',{className:'juscite-schedule-footer'},h('span',null,listing?`共 ${listing.total} 场 · 第 ${page} / ${pages} 页`:'排期总数暂不可读取'),h('div',{className:'juscite-schedule-actions'},button('上一页',()=>{setPage(page-1);setListing(null)},{disabled:!listing||page<=1}),button('下一页',()=>{setPage(page+1);setListing(null)},{disabled:!listing||page>=pages}))))
    const bottom=h('div',{className:'juscite-calendar-bottom'},h('section',{'aria-label':'传统历法',className:'juscite-calendar-culture'},h('h2',null,'传统历法 · '+selected),culture?h(React.Fragment,null,h('p',null,'农历'+culture.lunar.monthText+culture.lunar.dayText+' · '+culture.lunar.yearGanZhi+'年 · '+culture.lunar.zodiac+'年 · '+culture.lunar.dayGanZhi+'日'),h('h3',null,culture.hexagram.name+'卦 → '+culture.hexagram.changedName+'卦'),h('p',null,'上'+culture.hexagram.upper+'下'+culture.hexagram.lower+' · 第'+culture.hexagram.movingLine+'爻动'),h('p',null,'宜（民俗）：'+culture.yi.join('、')),h('p',null,'忌（民俗）：'+culture.ji.join('、')),h('details',null,h('summary',null,'公开起卦口径与历书来源'),h('p',null,culture.rule),h('a',{href:culture.source.url,target:'_blank',rel:'noreferrer'},culture.source.name)),h('p',{className:'muted'},culture.disclaimer)):h('p',null,'历法来源尚不可读取')),
      h('section',{'aria-label':'自所选日起7日内',className:'juscite-calendar-weekpanel'},h('h2',null,'自所选日起7日内'),h('p',{className:'muted'},selected+' 至 '+shiftDay(selected,6)+'；待办和期限只读呈现。'),data?Array.from({length:7},(_,i)=>shiftDay(selected,i)).map(date=>items(date).length?h('div',{key:date},h('h3',null,date+' · '+items(date).length+' 项'),items(date).map(item=>itemView(item,date+':'+(item.occurrenceId||item.id)))):null):h('p',null,'事项来源暂不可读取')))
    return h('section',{className:'juscite-schedule-page juscite-calendar-page','aria-label':'开庭日历'},h('header',{className:'juscite-schedule-heading'},h('div',null,h('h1',null,'开庭日历'),h('p',{className:'muted'},summary?`共 ${summary.count} 场记录 · 近30日 ${summary.near30} 场待办 · 节假日按已纳入的国务院公告标注`:'正在读取庭期来源')),h('time',{'aria-label':'当前时间',dateTime:new Date(now).toISOString(),className:'juscite-calendar-clock'},new Date(now).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}))),
      h('div',{className:'juscite-calendar-toolbar'},button('月历',()=>setView('month'),{'aria-pressed':view==='month'}),button('排期列表',()=>setView('list'),{'aria-pressed':view==='list'}),button('刷新节假日',()=>{void loadCalendar();void loadList()},{disabled:loading||busy}),button('连接日历',()=>setConnections(true),{disabled:busy}),button('导入日程',()=>file.current.click(),{disabled:busy}),button('导出日历',exportFile,{disabled:busy}),button('新增开庭',()=>open(),{className:'juscite-schedule-button primary',disabled:busy}),h('input',{ref:file,type:'file',hidden:true,accept:'.ics,text/calendar','aria-label':'选择ICS日程文件',onChange:event=>{void importFile(event)}})),
      h(ScanPanel,{cases,preservation:true}),
      !form&&error&&h('p',{role:'alert',className:'error'},error),notice&&h('p',{role:'status',className:'notice'},notice),problems.map(text=>h('p',{key:text,role:'status',className:'muted'},text)),view==='month'?monthView:listView,
      detail&&h('article',{'aria-label':'庭期详情',className:'juscite-schedule-detail'},h('header',{className:'juscite-schedule-heading'},h('h2',null,detail.hearing?.title||detail.legacyEvent.title),button('收起详情',()=>setDetail(null))),detail.hearing?h(React.Fragment,null,h('p',null,`${detail.hearing.date} ${detail.hearing.time}（北京时间） · ${hearingStates[detail.hearing.status]} · ${countdown(detail.hearing)}`),h('p',null,`${detail.hearing.court} ${detail.hearing.courtroom} · 审判长 ${detail.hearing.chiefJudge||'未登记'} · 承办法官 ${detail.hearing.judge||'未登记'} · 书记员 ${detail.hearing.clerk||'未登记'}`),h('p',null,detail.hearing.notes),actions(detail.hearing),h('details',null,h('summary',null,'修改与状态历史（'+detail.history.length+'）'),detail.history.map((entry,index)=>h('p',{key:index},new Date(entry.at).toLocaleString()+' · '+entry.kind+' · '+(entry.before?.date||'未登记')+' → '+entry.after.date+' '+hearingStates[entry.after.status])))):h('p',null,detail.note+' 原日程时间：'+detail.legacyEvent.start)),bottom,
      form&&h(HearingEditor,{initial:form,cases,busy,error,save,close:()=>setForm(null)}),connections&&h(CalendarConnections,{close:()=>setConnections(false)}),
      reschedule&&h(RescheduleModal,{initial:reschedule,busy,error,save:saveReschedule,close:()=>setReschedule(null)}))
  }
  // P08-W01（SCHEDULE-JOBS-SQL-01）：用户级定时 LLM 任务子页签。表单五种节奏
  // （manual/at/interval/daily/cron，daily/cron 带 IANA timeZone）；列表列显示
  // nextRunAt/lastStatus/lastMessage/revision；结果列只显示真实
  // result_summary/error_message；不发 reasoningEffort（现 turn 入口未接）。
  const jobKinds = [['manual', '手动运行'], ['at', '一次性'], ['interval', '固定间隔'], ['daily', '每天'], ['cron', 'Cron 表达式']]
  const jobStatusLabels = { idle: '未运行', queued: '排队中', running: '运行中', cancelling: '取消中', completed: '已完成', failed: '失败', cancelled: '已取消', error: '错误' }
  const newClientRunId = () => 'ui-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
  const blankJob = values => ({ id: '', revision: 0, title: '', prompt: '', workspaceRoot: '', modelId: '', mode: 'agent', kind: 'manual',
    at: '', everyMinutes: 60, anchorAt: '', hour: 9, minute: 0, timeZone: 'Asia/Shanghai', expression: '0 9 * * *', enabled: true, ...values })
  function jobScheduleFromForm(form) {
    if (form.kind === 'manual') return { kind: 'manual' }
    if (form.kind === 'at') return { kind: 'at', at: new Date(form.at).toISOString() }
    if (form.kind === 'interval') return { kind: 'interval', everyMinutes: Number(form.everyMinutes), anchorAt: form.anchorAt ? new Date(form.anchorAt).toISOString() : new Date().toISOString() }
    if (form.kind === 'daily') return { kind: 'daily', hour: Number(form.hour), minute: Number(form.minute), timeZone: form.timeZone }
    return { kind: 'cron', expression: form.expression, timeZone: form.timeZone }
  }
  function jobToForm(job) {
    return blankJob({ id: job.id, revision: job.revision, title: job.title, prompt: job.prompt, workspaceRoot: job.workspaceRoot, modelId: job.modelId,
      mode: job.mode || 'agent', kind: job.schedule?.kind || 'manual',
      ...(job.schedule?.kind === 'at' ? { at: job.schedule.at ? job.schedule.at.slice(0, 16) : '' } : {}),
      ...(job.schedule?.kind === 'interval' ? { everyMinutes: job.schedule.everyMinutes || 60 } : {}),
      ...(job.schedule?.kind === 'daily' ? { hour: job.schedule.hour ?? 9, minute: job.schedule.minute ?? 0, timeZone: job.schedule.timeZone || 'Asia/Shanghai' } : {}),
      ...(job.schedule?.kind === 'cron' ? { expression: job.schedule.expression || '0 9 * * *', timeZone: job.schedule.timeZone || 'Asia/Shanghai' } : {}) })
  }
  function ScheduledJobsTab() {
    const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
    const [form, setForm] = useState(null), [models, setModels] = useState([]), [modelError, setModelError] = useState('')
    const [detail, setDetail] = useState(null)
    const serial = useRef(0)
    const load = async () => {
      const sequence = ++serial.current
      try { const value = await request('/scheduled-jobs/list'); if (sequence === serial.current) { setData(value); setError('') } }
      catch (failure) { if (sequence === serial.current) { setData(null); setError(failure.message) } }
      finally { if (sequence === serial.current) setLoading(false) }
    }
    const run = async (work, message) => { setBusy(true); setError(''); setNotice(''); try { const value = await work(); if (message) setNotice(message); return value } catch (failure) { setError(failure.message); return null } finally { setBusy(false) } }
    // D004：5 秒刷新读真实 runningTaskIds/lastRun；不重开任务；禁用调度仍能看历史
    useEffect(() => { void load(); const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 5000); return () => { clearInterval(timer); serial.current++ } }, [])
    // admit application effect 的非 401/403 错误经本页现有 error 面显示
    useEffect(() => {
      const onAdmitError = event => { if (event?.detail) setError('定时任务会话接通失败：' + event.detail) }
      window.addEventListener('juscite-schedule-jobs-admit-error', onAdmitError)
      return () => window.removeEventListener('juscite-schedule-jobs-admit-error', onAdmitError)
    }, [])
    useEffect(() => { let live = true; request('/v1/runtime/models', undefined, true).then(value => { if (live) setModels(Array.isArray(value?.catalog?.entries) ? value.catalog.entries : []) }, failure => { if (live) setModelError(failure.message) }); return () => { live = false } }, [])
    const save = async event => {
      event.preventDefault()
      const value = await run(() => request(form.id ? '/scheduled-jobs/update' : '/scheduled-jobs/create', {
        ...(form.id ? { id: form.id, expectedRevision: form.revision } : {}),
        title: form.title, prompt: form.prompt, workspaceRoot: form.workspaceRoot, modelId: form.modelId, mode: form.mode,
        schedule: jobScheduleFromForm(form), enabled: form.enabled !== false,
      }), form.id ? '定时任务已保存，新节奏从现在起算' : '定时任务已创建')
      if (value) { setForm(null); await load() }
    }
    const edit = job => { setForm(job ? jobToForm(job) : blankJob()); setError(''); setNotice('') }
    const pauseJob = job => run(async () => { await request('/scheduled-jobs/pause', { id: job.id, expectedRevision: job.revision }); await load() }, '已暂停：到点不再开新轮，进行中的一轮不中断')
    const enableJob = job => run(async () => { await request('/scheduled-jobs/update', { id: job.id, expectedRevision: job.revision, enabled: true }); await load() }, '已启用，下次运行时间已重算')
    const runNow = job => run(async () => { await request('/scheduled-jobs/run', { id: job.id, expectedRevision: job.revision, clientRunId: newClientRunId() }); await load() }, '已发起本轮运行；真实结果回填后显示')
    const cancelInFlight = async job => {
      const target = await run(() => request('/scheduled-jobs/get?id=' + encodeURIComponent(job.id)), '')
      if (!target) return
      const inFlight = (target.runs || []).find(row => ['queued', 'running', 'cancelling'].includes(row.status))
      if (!inFlight) { setNotice('该任务没有在途回合'); return }
      await run(() => request('/scheduled-jobs/cancel-run', { runId: inFlight.id }), '已请求中断当前回合；等待真实终态后标记')
      await load()
    }
    const openDetail = async job => {
      const value = await run(() => request('/scheduled-jobs/get?id=' + encodeURIComponent(job.id)), '')
      if (value) { setDetail(current => current?.job?.id === job.id ? null : value); await load() }
    }
    const copyThreadId = job => run(async () => { await navigator.clipboard.writeText(job.lastThreadId); }, '会话 ID 已复制；可在对话列表中查找该会话')
    const jobs = data?.items || []
    const formField = (label, input, wide) => h('label', { className: wide ? 'wide' : undefined }, label, input)
    const jobRows = jobs.map(job => h('tr', { key: job.id, 'data-job-id': job.id },
      h('td', { 'data-label': '任务 / 节奏' }, h('strong', null, job.title), h('small', null, (jobKinds.find(([key]) => key === job.schedule?.kind)?.[1] || job.schedule?.kind || '?') + (job.enabled ? ' · 启用中' : ' · 已暂停'))),
      h('td', { 'data-label': '下次运行' }, job.nextRunAt || '—', h('small', null, job.nextRunAt ? new Date(job.nextRunAt).toLocaleString('zh-CN') : job.schedule?.kind === 'manual' ? '手动触发' : job.enabled ? '待计算' : '已暂停')),
      h('td', { 'data-label': '最近状态 / 结果' }, h('small', null, jobStatusLabels[job.lastStatus] || job.lastStatus), job.lastMessage ? h('div', { className: 'muted' }, job.lastMessage) : null),
      h('td', { 'data-label': '版本' }, job.revision),
      h('td', { 'data-label': '操作' }, h('div', { className: 'juscite-schedule-actions' },
        button('详情', () => openDetail(job), { disabled: busy }), button('编辑', () => edit(job), { disabled: busy }),
        job.enabled ? button('暂停', () => pauseJob(job), { disabled: busy }) : button('启用', () => enableJob(job), { disabled: busy }),
        button('立即运行', () => runNow(job), { disabled: busy }),
        ['queued', 'running', 'cancelling'].includes(job.lastStatus) ? button('取消在途', () => cancelInFlight(job), { disabled: busy }) : null,
        job.lastThreadId ? button('复制会话 ID', () => copyThreadId(job), { disabled: busy }) : null))))
    return h('section', { className: 'juscite-schedule-page', 'aria-label': '定时任务' },
      h('header', { className: 'juscite-schedule-heading' }, h('div', null,
        h('h1', null, '定时任务'),
        h('p', { className: 'muted' }, data
          ? `共 ${data.total} 项 · 执行需要 Juscite 正在运行且已登录；关程序不执行${data.runtimeStatus === 'auth_paused' ? ' · 登录已暂停，重新登录后自动恢复' : ''}`
          : loading ? '正在读取定时任务…' : '定时任务汇总暂不可用')),
        h('div', { className: 'juscite-schedule-actions' }, button('新建定时任务', () => edit(), { className: 'juscite-schedule-button primary', disabled: busy }))),
      // P14-W64：文本建单候选入口挂载点（只追加；onCreated 复用本页既有 load 刷新）
      h(TextToJobPanel, { models, onCreated: load }),
      data?.runtimeStatus === 'auth_paused' && h('p', { role: 'status', className: 'notice' }, '后台登录已暂停（401/403）：已停发新任务；重新进入应用登录后将自动补最近一轮。'),
      error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
      modelError && h('p', { className: 'muted' }, '模型目录暂不可读取：' + modelError),
      form && h('form', { className: 'juscite-schedule-editor', onSubmit: save, onKeyDown: event => { if (event.key === 'Escape' && !busy) setForm(null) } },
        h('h2', null, form.id ? '修改定时任务' : '新建定时任务'), h('div', { className: 'juscite-schedule-grid' },
          formField('任务标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: event => setForm(current => ({ ...current, title: event.target.value })) })),
          formField('模型', h('select', { 'aria-label': '模型', required: true, value: form.modelId, onChange: event => setForm(current => ({ ...current, modelId: event.target.value })) },
            h('option', { value: '' }, models.length ? '请选择模型目录中的模型' : '模型目录读取中…'), models.map(id => h('option', { key: id, value: id }, id)))),
          formField('工作区目录', h('input', { required: true, value: form.workspaceRoot, onChange: event => setForm(current => ({ ...current, workspaceRoot: event.target.value })), placeholder: '本机工作区绝对路径' })),
          formField('对话方式', h('select', { 'aria-label': '对话方式', value: form.mode, onChange: event => setForm(current => ({ ...current, mode: event.target.value })) }, h('option', { value: 'agent' }, '智能体'), h('option', { value: 'plan' }, '计划'))),
          formField('每轮提示词', h('textarea', { required: true, rows: 3, value: form.prompt, onChange: event => setForm(current => ({ ...current, prompt: event.target.value })) }), true),
          formField('运行节奏', h('select', { 'aria-label': '运行节奏', value: form.kind, onChange: event => setForm(current => ({ ...current, kind: event.target.value })) }, jobKinds.map(([value, label]) => h('option', { key: value, value }, label)))),
          form.kind === 'at' && formField('一次性时间', h('input', { required: true, type: 'datetime-local', value: form.at, onChange: event => setForm(current => ({ ...current, at: event.target.value })) })),
          form.kind === 'interval' && formField('间隔分钟', h('input', { required: true, type: 'number', min: 1, step: 1, value: form.everyMinutes, onChange: event => setForm(current => ({ ...current, everyMinutes: event.target.value })) })),
          form.kind === 'daily' && h(React.Fragment, null,
            formField('每天点（0-23）', h('input', { required: true, type: 'number', min: 0, max: 23, step: 1, value: form.hour, onChange: event => setForm(current => ({ ...current, hour: event.target.value })) })),
            formField('每天分（0-59）', h('input', { required: true, type: 'number', min: 0, max: 59, step: 1, value: form.minute, onChange: event => setForm(current => ({ ...current, minute: event.target.value })) })),
            formField('时区（IANA，存定后不随系统区漂移）', h('input', { required: true, value: form.timeZone, onChange: event => setForm(current => ({ ...current, timeZone: event.target.value })), placeholder: 'Asia/Shanghai' }), true)),
          form.kind === 'cron' && h(React.Fragment, null,
            formField('Cron 表达式（五个数字字段）', h('input', { required: true, value: form.expression, onChange: event => setForm(current => ({ ...current, expression: event.target.value })), placeholder: '0 9 * * *' })),
            formField('时区（IANA，存定后不随系统区漂移）', h('input', { required: true, value: form.timeZone, onChange: event => setForm(current => ({ ...current, timeZone: event.target.value })), placeholder: 'Asia/Shanghai' }), true))),
        h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '保存中…' : '保存定时任务'), button('取消编辑', () => setForm(null), { disabled: busy }))),
      h('div', { className: 'juscite-schedule-table-wrap', 'aria-busy': loading || busy },
        loading ? h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取定时任务…')
          : jobs.length ? h('table', null,
            h('thead', null, h('tr', null, ['任务 / 节奏', '下次运行', '最近状态 / 结果', '版本', '操作'].map(label => h('th', { key: label }, label)))),
            h('tbody', null, jobRows))
          : h('p', { className: 'juscite-schedule-empty' }, error ? '列表暂不可读取，请刷新重试。' : '还没有定时任务；点击右上角「新建定时任务」创建。')),
      detail && h('article', { className: 'juscite-schedule-detail', 'aria-label': '任务详情' },
        h('header', { className: 'juscite-schedule-heading' }, h('h2', null, detail.job?.title), button('收起详情', () => setDetail(null))),
        h('p', { className: 'muted' }, `模型 ${detail.job?.modelId || '未登记'} · ${detail.job?.workspaceRoot || ''} · 会话状态 ${detail.runtimeStatus || '—'}`),
        (detail.runs || []).length === 0 ? h('p', { className: 'muted' }, '还没有运行记录。')
          : h('table', null, h('thead', null, h('tr', null, ['开始时间', '触发', '状态', '真实结果 / 错误', '会话'].map(label => h('th', { key: label }, label)))),
            h('tbody', null, detail.runs.map(row => h('tr', { key: row.id },
              h('td', { 'data-label': '开始时间' }, row.startedAt ? new Date(row.startedAt).toLocaleString('zh-CN') : '—'),
              h('td', { 'data-label': '触发' }, row.triggerKind === 'manual' ? '手动' : '到点'),
              h('td', { 'data-label': '状态' }, jobStatusLabels[row.status] || row.status),
              h('td', { 'data-label': '真实结果 / 错误' }, row.errorMessage ? h('span', { className: 'error' }, row.errorMessage) : row.resultSummary || '—'),
              h('td', { 'data-label': '会话' }, row.threadId || '—')))))))
  }
  // P14-W64（claw:task:create-from-text）：期限页「从文本建任务」入口——
  // 粘贴/输入一句任务文本→POST /jobs/prepare-from-text 显示可编辑候选
  // （时间待填项高亮）→用户确认时间/范围/目标并补模型与工作区目录→调既有
  // 创建路由 /scheduled-jobs/create；确认前零自动提交（本组件只调只读候选
  // 路由，不预建任何任务）；确认后显示同一任务 ID 与下次运行。
  const toLocalInput = iso => { const d = new Date(iso); const pad = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) }
  function TextToJobPanel({ models, onCreated }) {
    const [text, setText] = useState(''), [parsed, setParsed] = useState(null), [drafts, setDrafts] = useState([])
    const [created, setCreated] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const editDraft = (index, patch) => setDrafts(current => current.map((row, i) => i === index ? { ...row, ...patch } : row))
    const parse = async event => {
      event.preventDefault()
      setBusy(true); setError(''); setNotice(''); setCreated({})
      try {
        const value = await request('/jobs/prepare-from-text', { text })
        setParsed(value)
        setDrafts((value.candidates || []).map(candidate => ({ title: candidate.title, dueAtLocal: candidate.dueAt ? toLocalInput(candidate.dueAt) : '', workspaceRoot: '', modelId: '' })))
        if ((value.candidates || []).length === 0) setNotice((value.ambiguities || []).join(' ') || '未从文本解析出任务候选。')
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    const confirmJob = async index => {
      const draft = drafts[index] || {}
      if (!draft.title?.trim() || !draft.modelId || !draft.workspaceRoot.trim()) { setError('请先补全任务目标、模型与工作区目录，再确认建单'); return }
      setBusy(true); setError(''); setNotice('')
      try {
        const value = await request('/scheduled-jobs/create', {
          title: draft.title, prompt: draft.title, workspaceRoot: draft.workspaceRoot.trim(), modelId: draft.modelId, mode: 'agent',
          schedule: draft.dueAtLocal ? { kind: 'at', at: new Date(draft.dueAtLocal).toISOString() } : { kind: 'manual' },
        })
        const job = value.job || {}
        setCreated(current => ({ ...current, [index]: job }))
        setNotice('已建单：' + job.id + ' · 下次运行 ' + (job.nextRunAt ? new Date(job.nextRunAt).toLocaleString('zh-CN') : '手动节奏，无下次运行'))
        onCreated?.()
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    const candidates = parsed?.candidates || []
    return h('section', { className: 'juscite-schedule-detail', 'aria-label': '从文本建任务（候选确认后才建单）' },
      h('h2', null, '从文本建任务'),
      h('p', { className: 'muted' }, '粘贴一句带时间/范围/目标任务的话；先生成可编辑候选，歧义时间保待填（高亮），逐条确认后才真正建单；准备过程零模型外写、零自动提交。'),
      h('form', { onSubmit: parse },
        h('textarea', { required: true, rows: 2, value: text, onChange: event => setText(event.target.value), 'aria-label': '待解析任务文本', placeholder: '例：下周三 10 点提醒我提交答辩', style: { width: '100%', maxWidth: 880 } }),
        h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || !text.trim() }, busy ? '解析中…' : '生成候选'))),
      error && h('p', { role: 'alert', className: 'error' }, error),
      notice && h('p', { role: 'status', className: 'notice' }, notice),
      (parsed?.ambiguities || []).length > 0 && candidates.length > 0 && h('ul', { className: 'muted' }, parsed.ambiguities.map((line, i) => h('li', { key: i }, line))),
      candidates.length ? h('ol', null, candidates.map((candidate, index) => {
        const draft = drafts[index] || {}, receipt = created[index]
        return h('li', { key: index, 'data-candidate-index': index },
          h('div', { className: 'juscite-schedule-grid' },
            h('label', null, '任务目标（可编辑）', h('input', { value: draft.title || '', onChange: event => editDraft(index, { title: event.target.value }) })),
            h('label', null, '运行时间', h('input', { type: 'datetime-local', className: candidate.dueAt ? undefined : 'juscite-schedule-due-pending', value: draft.dueAtLocal || '', 'aria-label': candidate.dueAt ? '运行时间' : '运行时间（待填）', placeholder: candidate.dueAt ? '' : '时间待填：人工确认后选择', onChange: event => editDraft(index, { dueAtLocal: event.target.value }) })),
            h('label', null, '模型', h('select', { 'aria-label': '模型', value: draft.modelId || '', onChange: event => editDraft(index, { modelId: event.target.value }) }, h('option', { value: '' }, models.length ? '请选择模型' : '模型目录读取中…'), models.map(id => h('option', { key: id, value: id }, id)))),
            h('label', null, '工作区目录', h('input', { value: draft.workspaceRoot || '', placeholder: '本机工作区绝对路径', onChange: event => editDraft(index, { workspaceRoot: event.target.value }) }))),
          h('p', { className: 'muted' }, '识别片段：' + (candidate.range || '—') + ' · 置信：' + (candidate.confidence === 'high' ? '高（日期与时点明确）' : '低（待人工确认）')),
          receipt ? h('p', { role: 'status', className: 'notice', 'data-created-job-id': receipt.id }, '已建单：' + receipt.id + ' · 下次运行 ' + (receipt.nextRunAt ? new Date(receipt.nextRunAt).toLocaleString('zh-CN') : '手动节奏，无下次运行'))
            : h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'button', className: 'juscite-schedule-button primary', disabled: busy || !draft.title?.trim() || !draft.modelId || !draft.workspaceRoot?.trim(), onClick: () => { void confirmJob(index) } }, busy ? '建单中…' : '确认建单')))
      })) : null)
  }
  // P07-W52（A0432）：办案日程子面——六类筛选、待确认列表（proposed）、等谁/从何日
  // 起等列、来源跳转（source_ref→现案件/文书定位）、确认/完成按钮（确认带
  // expectedRevision，409 时提示已变更并重取）。拟办记录不进真实期限/庭期计数：
  // 真实期限/庭期仍是「期限管理」「开庭日历」的登记面，proposed 只在本子面待确认区。
  const caseScheduleKinds = { motion: '动议', evidence: '证据', deadline: '期限跟踪', external: '等待外部', meeting: '会访', other: '其他办案事项' }
  const caseScheduleDueLabels = { due_at: '到期', waiting_on: '等谁', waiting_since: '从何日起等' }
  function CaseScheduleTab({ caseId, setCaseId, cases, nameOfCase, onNavigateApplication }) {
    const [rows, setRows] = useState(null), [kind, setKind] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
    // P08-W02（K0180）：详情/编辑表单（八类下拉带 expectedRevision 乐观锁）与撤销完成；
    // （A0429）文本解析候选区（确认才入日程）。
    const [form, setForm] = useState(null), [categories, setCategories] = useState([])
    const [parseText, setParseText] = useState(''), [parsed, setParsed] = useState(null)
    const serial = useRef(0)
    const load = async () => {
      const sequence = ++serial.current; setLoading(true)
      try {
        const value = await request('/reminders?' + new URLSearchParams({ includeDone: '1', includeProposed: '1', ...(caseId ? { caseId } : {}), limit: '500' }))
        if (sequence === serial.current) { setRows(value.reminders || []); setError('') }
      } catch (failure) { if (sequence === serial.current) { setRows(null); setError(failure.message) } }
      finally { if (sequence === serial.current) setLoading(false) }
    }
    useEffect(() => { void load(); return () => { serial.current++ } }, [caseId])
    useEffect(() => { let live = true; request('/reminders/categories').then(value => { if (live) setCategories(Array.isArray(value.categories) ? value.categories : []) }, () => { if (live) setCategories([]) }); return () => { live = false } }, [])
    const run = async (work, message) => {
      setBusy(true); setError(''); setNotice('')
      try { await work(); if (message) setNotice(message); await load() }
      catch (failure) { setError(failure.status === 409 ? '该记录已被其他窗口修改（版本已变更），已重新读取，请核对后重试。' : failure.message) }
      finally { setBusy(false) }
    }
    const confirm = row => run(() => request('/reminders/confirm', { id: row.id, expectedRevision: row.revision }), '已确认生效；要成为真实法律期限/庭期请到「期限管理」或「开庭日历」登记。')
    const done = row => run(() => request('/reminders/done', { id: row.id }), '已标为完成。')
    const undo = row => run(() => request('/reminders/undo', { id: row.id }), '已撤销完成；记录恢复为未完成。')
    const openSource = row => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: row.case_id, sourceRef: row.meta.source_ref || undefined }) === false) setError('来源页面暂不可用；来源依据仍完整保留在本条记录里。') }
    const locateCase = row => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: row.case_id }) === false) setError('案件入口暂不可用；记录保留不变。') }
    const detailRow = row => run(async () => { const value = await request('/reminders/item?id=' + encodeURIComponent(row.id)); setForm(value.reminder) }, '')
    const saveRow = event => {
      event.preventDefault()
      void run(async () => {
        await request('/reminders/update', { id: form.id, expectedRevision: form.revision, title: form.title, due_at: form.due_at, note: form.note, category: form.category })
        setForm(null)
      }, '已保存；改到期时间后按新时点提醒，手录日期不会被当作法定期限。')
    }
    const dueCell = row => {
      if (row.meta.due_type === 'waiting_on') return `等 ${row.meta.waiting_on || '—'}${row.meta.waiting_since ? `（自 ${row.meta.waiting_since} 起）` : ''}`
      if (row.meta.due_type === 'waiting_since') return `自 ${row.meta.waiting_since || '—'} 起等`
      return row.due_at || '未定日'
    }
    const tableOf = (label, list, actions) => h('section', { 'aria-label': label },
      h('h2', null, `${label}（${list.length}）`),
      list.length === 0 ? h('p', { className: 'muted' }, '当前筛选下暂无记录。') : h('div', { className: 'juscite-schedule-table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['事项', '六类', '八类', '到期 / 等待', '来源依据', '来源材料', '关联案件', '操作'].map(text => h('th', { key: text }, text)))),
        h('tbody', null, list.map(row => h('tr', { key: row.id, 'data-case-schedule-id': row.id },
          h('td', { 'data-label': '事项' }, h('strong', null, row.title), row.note ? h('small', null, row.note) : null),
          h('td', { 'data-label': '六类' }, caseScheduleKinds[row.meta.kind] || row.meta.kind || '—', h('small', null, caseScheduleDueLabels[row.meta.due_type] || row.meta.due_type || '')),
          h('td', { 'data-label': '八类' }, row.category || '其他'),
          h('td', { 'data-label': '到期 / 等待' }, dueCell(row)),
          h('td', { 'data-label': '来源依据' }, row.meta.source_ref || '—'),
          h('td', { 'data-label': '来源材料' }, row.origin ? `${row.origin.materialId || '—'}${row.origin.revision !== undefined && row.origin.revision !== null ? ' · rev ' + row.origin.revision : ''}` : '—'),
          h('td', { 'data-label': '关联案件' }, nameOfCase(row.case_id)),
          h('td', { 'data-label': '操作' }, actions(row))))))))
    const filtered = (rows || []).filter(row => kind === '' || row.meta.kind === kind)
    const pending = filtered.filter(row => row.meta.state === 'proposed' && !row.done)
    const effective = filtered.filter(row => row.meta.state !== 'proposed' && !row.done)
    // P08-W02（K0121）：等待=有来源材料（origin）但尚未确认生效的记录，单独成区；
    // 分组视图（groupBy=origin）由后端按 case_id+category+due_at 分组、组内保留各自
    // 法定依据/原日期——此处呈现只做筛选，不合并记录。
    const waiting = filtered.filter(row => row.origin && row.meta.state !== 'confirmed' && !row.done)
    const rowActions = row => h('div', { className: 'juscite-schedule-actions' },
      row.meta.state === 'proposed' ? button('确认生效', () => confirm(row), { disabled: busy }) : row.done ? button('撤销完成', () => undo(row), { disabled: busy }) : button('完成', () => done(row), { disabled: busy }),
      // P13-W175（K0465）：候选驳回——不进正式列表；走现有删除面（候选记录本身
      // 移除，来源材料与原文不回收）。
      row.meta.state === 'proposed' && button('驳回', () => run(() => request('/reminders/delete', { id: row.id }), '已驳回该候选；不进正式列表，来源材料保留不变。'), { disabled: busy }),
      button('详情 / 编辑', () => { void detailRow(row) }, { disabled: busy }),
      row.meta.source_ref && button('查来源', () => openSource(row), { disabled: busy }),
      row.case_id && button('定位案件', () => locateCase(row), { disabled: busy }))
    const parse = () => run(async () => {
      const value = await request('/reminders/parse', { text: parseText })
      setParsed(value)
      if ((value.candidates || []).length === 0 && (value.unparsed || []).length === 0) setNotice('未从文本解析出候选；只认绝对日期（YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年MM月DD日），相对日期不猜。')
    }, '')
    const confirmCandidate = candidate => run(async () => {
      if (candidate.confirmedEventId) { setNotice('该候选已入日程，不重复创建。'); return }
      await request('/events', { title: candidate.title, start: candidate.date + 'T' + (candidate.time ?? '00:00') + ':00+08:00' })
      const value = await request('/reminders/parse', { text: parseText })
      setParsed(value)
    }, '已确认入日程；重跑相同 span 不会再出现确认入口。')
    return h('section', { className: 'juscite-schedule-page', 'aria-label': '办案日程' },
      h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '办案日程'),
        h('p', { className: 'muted' }, rows ? `待确认 ${pending.length} 条 · 等待来源确认 ${waiting.length} 条 · 已生效 ${effective.length} 条 · 已完成 ${filtered.filter(row => row.done).length} 条；拟办不进真实期限/庭期统计` : loading ? '正在读取办案日程…' : '办案日程暂不可用')),
        h('div', { className: 'juscite-schedule-actions' }, button('刷新', () => { void load() }, { disabled: loading || busy }))),
      error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
      form && h('form', { className: 'juscite-schedule-editor', 'aria-label': '编辑办案日程提醒', onSubmit: saveRow, onKeyDown: event => { if (event.key === 'Escape' && !busy) setForm(null) } },
        h('h2', null, '提醒详情 / 编辑'), h('div', { className: 'juscite-schedule-grid' },
          h('label', null, '标题', h('input', { required: true, value: form.title, onChange: event => setForm(current => ({ ...current, title: event.target.value })) })),
          h('label', null, '八类', h('select', { 'aria-label': '八类', value: form.category || '其他', onChange: event => setForm(current => ({ ...current, category: event.target.value })) }, (categories.length ? categories : ['其他']).map(value => h('option', { key: value, value }, value)))),
          h('label', null, '到期时间', h('input', { value: form.due_at || '', onChange: event => setForm(current => ({ ...current, due_at: event.target.value })), placeholder: 'YYYY-MM-DD HH:mm；留空=未定日' })),
          h('label', { className: 'wide' }, '备注（法定依据原文等）', h('textarea', { rows: 2, value: form.note || '', onChange: event => setForm(current => ({ ...current, note: event.target.value })) }))),
        h('p', { className: 'muted' }, `记录版本 ${form.revision}${form.origin ? ` · 来源材料 ${form.origin.materialId || '—'}${form.origin.revision !== undefined && form.origin.revision !== null ? ' rev ' + form.origin.revision : ''}` : ''}；手录非日期与未知类型不会被伪报为法定期限。`),
        h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '保存中…' : '保存修改'), button('取消编辑', () => setForm(null), { disabled: busy }))),
      h('section', { 'aria-label': '文本解析建提醒（候选确认后才入日程）' },
        h('h2', null, '从文本解析提醒候选'),
        h('p', { className: 'muted' }, '粘贴含绝对日期与时间的材料文本；候选先预览，逐条确认才落正式日程；未指定时间的候选标注「未指定时间（可全天）」，不自动补 9 点。'),
        h('form', { onSubmit: event => { event.preventDefault(); void parse() } },
          h('textarea', { required: true, rows: 3, value: parseText, onChange: event => setParseText(event.target.value), 'aria-label': '待解析文本', placeholder: '例：2026年12月15日上午9点开庭；同日下午15点会见当事人。', style: { width: '100%', maxWidth: 880 } }),
          h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || !parseText.trim() }, busy ? '解析中…' : '解析候选'))),
        parsed?.unparsed?.length > 0 && h('p', { role: 'note' }, '以下日期片段无法构成真实日历日期，未入候选：' + parsed.unparsed.map(row => row.text).join('、')),
        parsed?.candidates?.length ? h('ul', null, parsed.candidates.map((candidate, index) => h('li', { key: index },
          h('strong', null, candidate.title),
          h('span', null, ` · ${candidate.date}${candidate.time ? ' ' + candidate.time : ' · 未指定时间（可全天）'}`),
          candidate.confirmedEventId ? h('span', { className: 'muted' }, ' · 已入日程') : button('确认入日程', () => { void confirmCandidate(candidate) }, { disabled: busy })))) : null),
      h('div', { className: 'juscite-schedule-filters' },
        h('label', null, '六类筛选', h('select', { 'aria-label': '六类筛选', value: kind, onChange: event => setKind(event.target.value) },
          h('option', { value: '' }, '全部六类'), Object.entries(caseScheduleKinds).map(([value, label]) => h('option', { key: value, value }, label)))),
        h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: event => setCaseId(event.target.value) },
          h('option', { value: '' }, '全部案件'), cases.map(row => h('option', { key: row.id, value: row.id }, row.title))))),
      loading && !rows ? h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取办案日程…') : h(React.Fragment, null,
        tableOf('待确认（来源提取候选）', pending, rowActions),
        tableOf('等待来源确认（有来源材料、尚未确认生效）', waiting, rowActions),
        tableOf('已生效记录', effective, rowActions)))
  }
  function Advanced({filters,change,path,params}) {
    const [error,setError]=useState('')
    async function download(){
      try{
        const rows=[]
        for(let page=1;;page++){
          const result=await request(path+'?'+new URLSearchParams({...params,...filters,page,pageSize:100,export:1}))
          const chunk=result[path.slice(1)]
          rows.push(...chunk)
          if(rows.length>=result.total)break
          if(!chunk.length)throw Error('列表已变化，请重新导出')
        }
        if(!rows.length)throw Error('没有有权导出的匹配记录')
        const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}))
        const link=document.createElement('a');link.download='已筛选日程.json';link.href=url;link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000);setError('')
      }catch(e){setError(e.message)}
    }
    return h('div',{className:'juscite-schedule-grid'},
      ...[['from','起始日'],['to','截至日'],['assignee','承办标识'],['type','类型（多项用逗号隔开）']].map(([key,label])=>
        h(Field,{key,label,type:['from','to'].includes(key)?'date':'text',value:filters[key]||'',onChange:e=>change({...filters,[key]:e.target.value.replaceAll('，',',')})})),
      button('导出筛选结果',download),error&&h('p',{role:'alert'},error))
  }
  function Evidence({row}){
    const [context,update]=useState(null)
    const locate=async()=>{
      try{const value=await request('/deadlines/extract/start',{caseId:row.caseId,locate:row});update({row,value})}
      catch(error){update({row,error:error.message})}
    }
    return h('div',{style:{overflowWrap:'anywhere'}},
      h('strong',null,row.title+' · '+(row.date||'待核')),
      h('p',null,[row.assetKey,row.start,row.ruleVersion,row.basis,row.period,row.trigger,row.reason].filter(Boolean).join(' · ')),
      row.quote&&h('details',null,h('summary',null,row.materialId+' · '+row.revision+' · 第'+row.page+'页 · 第'+row.segment+'段 · 字符 '+row.offset+'–'+row.end),
        h('blockquote',null,row.quote),button('复读原页上下文',locate),
        context?.row===row&&(context.error?h('p',{role:'alert'},context.error):h('p',null,context.value.before,h('mark',null,context.value.quote),context.value.after))))
  }
  function ScanPanel({cases,preservation=false,accept}){
    const [opened,setOpen]=useState(false),[caseId,pick]=useState(''),[items,setItems]=useState([]),[materialId,select]=useState('')
    const [model,setModel]=useState(''),[plan,setPlan]=useState(null),[rows,setRows]=useState([]),[message,note]=useState('')
    const [busy,working]=useState(false),[checked,tick]=useState([]),[active,setActive]=useState(null),[allow,setAllow]=useState(false)
    const seq=useRef(0),stop=useRef(false),current=useRef(null)
    const mode=preservation?'preservation':'extract'
    const start='/deadlines/extract/start',batch='/deadlines/extract/batch'
    const halt=()=>{stop.current=true;if(current.current)request(batch,{...current.current,cancel:true}).catch(e=>note(e.message))}
    useEffect(()=>()=>{seq.current++;halt()},[])
    async function run(action){
      const id=++seq.current
      note('');working(true);stop.current=false
      try{await action(id)}catch(e){if(id===seq.current)note(e.message)}
      finally{if(id===seq.current){working(false);setActive(null);current.current=null}}
    }
    function clear(){setRows([]);setPlan(null);tick([]);setAllow(false);note('')}
    function choose(id){
      clear();pick(id);select('');setItems([])
      if(id&&preservation)run(async()=>setItems((await request(start,{caseId:id,list:true})).items))
    }
    async function process(value,previous){
      let results=previous.filter(r=>r.status==='done'||r.candidates)
      setRows(results)
      for(let batchId=1;batchId<=value.batchCount&&!stop.current;batchId++){
        if(results.some(r=>r.batchId===batchId))continue
        current.current={caseId,scanId:value.scanId,batchId}
        setActive(batchId)
        if(!preservation)setAllow(false)
        const result=await request(batch,{...current.current,model,allowOutbound:allow})
        results=[...results,result];setRows(results)
        if(!preservation)break
      }
      setAllow(false)
    }
    function begin(resume){
      clear()
      run(async()=>{
        const value=await request(start,{caseId,mode,materialId,resume})
        setPlan(value)
        if(preservation)await process(value,value.results||[])
        else setRows((value.results||[]).filter(r=>r.status==='done'))
      })
    }
    const candidates=rows.flatMap(row=>row.candidates||[])
    const valid=candidates.filter(r=>r.date&&!r.release)
    const store=selected=>run(async()=>{
      let n=0
      for(const row of selected){
        if(stop.current)break
        const data={caseId,mode:'manual',title:row.title,dueDate:row.date,type:'保全',candidate:row,sourceConfirmed:true}
        if(row.release){
          const matches=(await request('/deadlines?'+new URLSearchParams({caseId,type:'保全',pageSize:100}))).deadlines.filter(v=>v.origin?.assetKey===row.assetKey)
          if(matches.length!==1)throw Error('请先在期限页确认唯一关联的保全记录')
          const v=matches[0]
          if(!window.confirm('确认解除 '+v.title+'（'+v.dueDate+'）并取消该条期限？'))return
          Object.assign(data,{releaseId:v.id,releaseRevision:v.revision})
        }
        const result=await request('/deadlines/save',data)
        n++;note('已处理 '+n+' 项，最近一项 '+result.deadline.id+(result.preserved?' · 已保留原登记，请核对是否过期':''))
        window.dispatchEvent(new Event('juscite-business-facts-changed'))
      }
      tick([])
    })
    return h('section',{className:'juscite-schedule-detail'},
      button(preservation?'保全到期推算':'从材料提取期限',()=>setOpen(!opened),{'aria-expanded':opened,disabled:busy}),
      opened&&h(React.Fragment,null,
        h('p',null,'仅供复核。请核对原件、起算事实、期限与适用依据，法律效力未知。'),
        h('label',null,'扫描案件',h('select',{disabled:busy,value:caseId,onChange:e=>choose(e.target.value)},h('option',{value:''},'请选择案件'),cases.map(v=>h('option',{key:v.id,value:v.id},v.title)))),
        preservation&&h('label',null,'裁定材料',h('select',{disabled:busy,value:materialId,onChange:e=>{clear();select(e.target.value)}},h('option',{value:''},'请选择材料'),items.map(v=>h('option',{key:v.document,value:v.document},v.title)))),
        button('本机扫描',()=>begin(false),{disabled:busy||!caseId||preservation&&!materialId}),
        button('恢复上次批次',()=>begin(true),{disabled:busy||!caseId}),busy&&button('停止处理',halt),
        message&&h('p',{role:'status'},message),
        plan&&h(React.Fragment,null,
          h('p',null,'按批处理，每批最多 80 段、正文约 11000 字符。已读 '+plan.pages+' 页 / '+plan.segments+' 段 · '+rows.length+'/'+plan.batchCount+' 批'+(active?' · 处理中 '+active:'')+' · 跳过 '+rows.reduce((n,r)=>n+(r.skipped?.length||0),0)+' 段'),
          h('details',null,h('summary',null,plan.partial?'覆盖不完整，请核对缺页或失效来源':'本次范围仅含已发布材料'),plan.documents.map(v=>h('p',{key:v.materialId},v.title+' · '+v.revision)),plan.missing.map((v,i)=>h('p',{key:i},v.materialId+' · '+v.reason+' '+(v.page||'')))),
          rows.some(r=>r.skipped?.length>0)&&h('details',null,h('summary',null,'部分材料失效，需重新扫描'),rows.flatMap(r=>r.skipped||[]).map((v,i)=>h('p',{key:i},v.materialId+' · '+v.revision+' · 第'+v.page+'页 · 第'+v.segment+'段'))),
          !preservation&&rows.length<plan.batchCount&&h('div',null,
            h(Field,{label:'已配置模型标识',value:model,disabled:busy,onChange:e=>{setModel(e.target.value);setAllow(false)}}),
            h('label',null,h('input',{type:'checkbox',checked:allow,disabled:busy,onChange:e=>setAllow(e.target.checked)}),'我确认有权将下一批预筛摘录发送给所选模型'),
            button('提取下一批',()=>run(()=>process(plan,rows)),{disabled:busy||!allow||!model})),
          preservation&&valid.length>0&&h('div',null,button('选中可登记项',()=>tick(valid),{disabled:busy}),button('已核对原件，登记所选 '+checked.length+' 项',()=>store(checked),{disabled:busy||!checked.length})),
          candidates.map((r,i)=>h('article',{key:i},h(Evidence,{row:r}),
            !preservation?button('带入预览',()=>accept(r),{disabled:busy||r.unlocated}):r.date&&(
              r.release?button('核对解除记录',()=>store([r]),{disabled:busy}):h('label',null,h('input',{type:'checkbox',disabled:busy,checked:checked.includes(r),onChange:e=>tick(e.target.checked?[...checked,r]:checked.filter(v=>v!==r))}),'登记此项'))))
        )))
  }
  const css = `
    .juscite-schedule-page{max-width:1260px;padding:24px;color:var(--ds-text)}.juscite-schedule-heading{display:flex;justify-content:space-between;align-items:center;gap:14px}.juscite-schedule-heading h1{font-size:22px;margin:0}.juscite-schedule-heading h2{font-size:17px;margin:0}.juscite-schedule-page .muted{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-schedule-page .error{color:var(--ds-danger);font-size:13px}.juscite-schedule-page .notice{color:var(--ds-accent);font-size:13px}.juscite-schedule-button{font:inherit;cursor:pointer;padding:7px 10px;min-height:34px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card)}.juscite-schedule-button:disabled{opacity:.5;cursor:default}.juscite-schedule-button.primary{color:var(--ds-accent-foreground,#fff);background:var(--ds-accent);border-color:var(--ds-accent)}.juscite-schedule-button:hover:not(:disabled){background:var(--ds-surface-hover)}.juscite-schedule-button.primary:hover:not(:disabled){filter:brightness(.95);background:var(--ds-accent)}
    .juscite-schedule-editor,.juscite-schedule-detail{border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);padding:18px;margin:18px 0}.juscite-schedule-editor h2{font-size:17px;margin:0 0 16px}.juscite-schedule-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:880px}.juscite-schedule-grid label,.juscite-schedule-filters label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}.juscite-schedule-grid .wide{grid-column:1/-1}.juscite-schedule-grid label.inline{flex-direction:row;align-items:center}.juscite-schedule-page input,.juscite-schedule-page select,.juscite-schedule-page textarea{font:inherit;padding:8px 10px;min-height:36px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);max-width:100%}.juscite-schedule-page input[type=checkbox]{min-height:0}.juscite-schedule-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.juscite-schedule-confirm{display:flex;align-items:center;gap:8px;margin:14px 0;font-size:13px}.juscite-schedule-filters{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:20px 0 14px}.juscite-schedule-filters label{min-width:135px}.juscite-schedule-calculation{margin:16px 0;padding:14px;background:var(--ds-accent-soft);border-radius:6px;font-size:13px;line-height:1.7}.juscite-schedule-calculation h3{margin:0 0 10px;font-size:16px}.juscite-schedule-calculation p{margin:7px 0}.juscite-schedule-calculation small{display:block;color:var(--ds-text-muted)}.juscite-schedule-calculation a{color:var(--ds-accent)}.juscite-schedule-history{padding:10px 0;border-top:1px solid var(--ds-border)}.juscite-schedule-page summary{cursor:pointer;line-height:1.8;font-size:13px}
    .juscite-schedule-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-schedule-page table{border-collapse:collapse;width:100%;font-size:13px;min-width:760px}.juscite-schedule-page th,.juscite-schedule-page td{text-align:left;vertical-align:top;padding:13px 12px;border-bottom:1px solid var(--ds-border-muted)}.juscite-schedule-page th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-schedule-page tr:last-child td{border-bottom:0}.juscite-schedule-page td small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-schedule-page td .juscite-schedule-actions{margin:0;min-width:210px}.juscite-schedule-page td button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-schedule-empty{padding:28px 16px;text-align:center;color:var(--ds-text-muted);font-size:13px}.juscite-schedule-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--ds-text-muted);font-size:12px;padding-top:4px}.juscite-schedule-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
    @media(max-width:640px){.juscite-schedule-page{padding:16px}.juscite-schedule-heading{align-items:flex-start}.juscite-schedule-grid{grid-template-columns:1fr}.juscite-schedule-grid .wide{grid-column:auto}.juscite-schedule-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-schedule-filters label{min-width:0}.juscite-schedule-page table{min-width:0}.juscite-schedule-page thead{display:none}.juscite-schedule-page tr{display:block;border-bottom:1px solid var(--ds-border);padding:10px 12px}.juscite-schedule-page td{display:block;padding:5px 0;border:0}.juscite-schedule-page td:before{content:attr(data-label);display:inline-block;min-width:85px;font-size:11px;color:var(--ds-text-muted)}.juscite-schedule-page td small{display:inline-block;margin:0 0 0 8px}.juscite-schedule-page td .juscite-schedule-actions{min-width:0;margin-top:5px}}
    /* P14-W64 文本建单候选：时间待填项高亮 */
    .juscite-schedule-due-pending{border-color:var(--ds-accent);background:var(--ds-accent-soft);box-shadow:inset 0 0 0 1px var(--ds-accent)}
  `
  const calendarCss=`
    .juscite-calendar-page{max-width:1540px}.juscite-calendar-clock{font-size:22px;font-variant-numeric:tabular-nums;white-space:nowrap;letter-spacing:1px}.juscite-calendar-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:18px 0}.juscite-calendar-toolbar [aria-pressed=true],.juscite-calendar-tabs [aria-selected=true]{color:var(--ds-accent);border-color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px}.juscite-calendar-monthnav{display:flex;align-items:center;gap:12px;margin:8px 0 14px}.juscite-calendar-monthnav h2{font-size:18px;font-weight:550;margin:0 4px}.juscite-calendar-grid{border:1px solid var(--ds-border);border-radius:8px;overflow:hidden;background:var(--ds-surface-card)}.juscite-calendar-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}.juscite-calendar-week [role=columnheader]{text-align:center;font-size:12px;color:var(--ds-text-muted);padding:10px 0;background:var(--ds-surface-hover)}.juscite-calendar-day{font:inherit;min-width:0;min-height:90px;text-align:left;padding:9px 7px;background:var(--ds-surface-card);border:0;border-top:1px solid var(--ds-border-muted);border-right:1px solid var(--ds-border-muted);color:var(--ds-text);cursor:pointer;position:relative}.juscite-calendar-day:nth-child(7){border-right:0}.juscite-calendar-day:hover{background:var(--ds-surface-hover)}.juscite-calendar-day[aria-selected=true]{background:var(--ds-accent-soft);box-shadow:inset 0 0 0 2px var(--ds-accent)}.juscite-calendar-day[aria-current=date] .juscite-calendar-date{font-weight:700;color:var(--ds-accent)}.juscite-calendar-day.outside{color:var(--ds-text-muted);background:var(--ds-surface-hover)}.juscite-calendar-date{display:flex;align-items:center;justify-content:space-between;font-variant-numeric:tabular-nums}.juscite-calendar-day em{font-size:10px;font-style:normal;padding:1px 3px;border-radius:3px}.juscite-calendar-day .holiday{color:var(--ds-danger);background:var(--ds-surface-hover)}.juscite-calendar-day .makeup{color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-day small{font-size:10px;display:block;margin:5px 0;color:var(--ds-text-muted)}.juscite-calendar-badges{display:flex;flex-wrap:wrap;gap:3px}.juscite-calendar-badges i{font-style:normal;font-size:9px;white-space:nowrap;color:var(--ds-accent);background:var(--ds-accent-soft);padding:1px 3px;border-radius:3px}.juscite-calendar-daypanel{float:none;width:auto;padding:16px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);max-height:710px;overflow:auto}.juscite-calendar-daypanel h2{font-size:14px}.juscite-calendar-item{padding:12px 0;border-bottom:1px solid var(--ds-border-muted);font-size:12px;line-height:1.7;overflow-wrap:anywhere}.juscite-calendar-item:last-child{border:0}.juscite-calendar-item strong{font-weight:550}.juscite-calendar-item p{color:var(--ds-text-muted);margin:4px 0}.juscite-calendar-item button{font-size:11px;padding:4px 7px;min-height:28px}.juscite-calendar-bottom{align-items:start;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;margin-top:20px}.juscite-calendar-culture,.juscite-calendar-weekpanel{padding:18px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);font-size:12px;line-height:1.8}.juscite-calendar-bottom h2{font-size:16px;font-weight:550;margin:0 0 12px}.juscite-calendar-bottom h3{font-size:14px;font-weight:550}.juscite-calendar-weekpanel{max-height:650px;overflow:auto}.juscite-calendar-culture a{color:var(--ds-accent)}.juscite-calendar-search{display:flex;flex-direction:column;gap:8px;font-size:12px;max-width:500px;margin:18px 0}.juscite-calendar-tabs{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:14px}.juscite-calendar-sort{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:nowrap}.juscite-calendar-page table{min-width:1100px}.juscite-calendar-page td .juscite-schedule-actions{min-width:260px}
    .juscite-calendar-overlay{position:fixed;inset:0;background:#0005;z-index:60;display:flex;align-items:center;justify-content:center;padding:20px}.juscite-calendar-modal{width:800px;max-width:100%;max-height:calc(100vh - 40px);overflow:auto;padding:22px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:10px;box-shadow:0 18px 55px #0003}.juscite-calendar-modal.fullscreen{width:100%;height:100%;max-height:none}.juscite-calendar-modal>.juscite-schedule-heading{margin-bottom:18px}.juscite-calendar-modal h2{font-size:18px}.juscite-calendar-modal h3{font-size:15px}.juscite-calendar-modal .juscite-schedule-grid{max-width:none}.juscite-calendar-connection-row{display:flex;flex-wrap:wrap;gap:10px 20px;padding:7px 0;font-size:12px}.juscite-calendar-connection-row label{display:flex;align-items:center;gap:6px}.juscite-calendar-page .juscite-calendar-modal .inline{display:flex;flex-direction:row;align-items:center;gap:8px}.juscite-calendar-overlay [role=alertdialog]{border-top:1px solid var(--ds-border);margin-top:12px;padding-top:8px;font-size:12px}
    @media(max-width:1120px){.juscite-calendar-layout{grid-template-columns:minmax(0,1fr)}.juscite-calendar-daypanel{max-height:370px}.juscite-calendar-bottom{grid-template-columns:1fr}}@media(max-width:640px){.juscite-calendar-clock{font-size:18px}.juscite-calendar-day{padding:7px 3px;min-height:84px}.juscite-calendar-day small{font-size:9px}.juscite-calendar-badges i{font-size:8px;padding:0 1px}.juscite-calendar-monthnav{gap:8px}.juscite-calendar-monthnav h2{font-size:16px}.juscite-calendar-page table{min-width:0}.juscite-calendar-page td .juscite-schedule-actions{min-width:0}.juscite-calendar-overlay{padding:10px}.juscite-calendar-modal{padding:16px;max-height:calc(100vh - 20px)}.juscite-calendar-modal .juscite-schedule-heading{align-items:flex-start}}
  `
  export default { name: 'juscite-schedule-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css+calendarCss; document.head.appendChild(style); return () => style.remove() }, undefined, 'application')
    // P08-W01 admit application effect（SCHEDULE-JOBS-SQL-01 client_effect_snippet）：
    // 启动即 POST /scheduled-jobs/session/admit，并监听 juscite:access-changed 重发；
    // 401/403 静默（调度端随后清凭据并暂停），其余错误走现有 error 面显示。
    ctx.effect(() => {
      const admit = () => request('/scheduled-jobs/session/admit', {}).catch(error => {
        if (error.status !== 401 && error.status !== 403) window.dispatchEvent(new CustomEvent('juscite-schedule-jobs-admit-error', { detail: String(error.message || error) }))
      })
      void admit()
      const onAdmitError = event => { if (event?.detail) console.warn('[juscite-schedule-links] 定时会话接通失败：', event.detail) }
      window.addEventListener('juscite:access-changed', admit)
      window.addEventListener('juscite-schedule-jobs-admit-error', onAdmitError)
      return () => { window.removeEventListener('juscite:access-changed', admit); window.removeEventListener('juscite-schedule-jobs-admit-error', onAdmitError) }
    }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-deadlines', id: 'butler-deadlines', scope: 'application', category: 'deadlines', order: 5, label: '期限管理' }, props => h(DeadlinesPage, props))
    ctx.slots.register({name:'sidebar.pages',key:'hearing-calendar',id:'hearing-calendar',scope:'application',category:'deadlines',order:0,label:'开庭日历'},props=>h(HearingCalendarPage,props))
  } }
