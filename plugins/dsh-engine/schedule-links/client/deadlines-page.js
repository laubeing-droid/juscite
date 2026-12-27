/* 期限管理页（DeadlinesPage）及其子视图。 */
import React from 'react'
import { Calculation, Field, TRAY_ENABLED_STORAGE_KEY, button, caseRead, h, readTrayEnabled, reportReminderTrayStatus, request, states } from './client-shared.js'
import { ScheduledJobsTab } from './scheduled-jobs-tab.js'
import { CaseScheduleTab } from './case-schedule-tab.js'

const { useState, useEffect, useRef, useId } = React
const newDeadline = (v = {}) => ({
  title: '', mode: 'manual', caseId: '', nodeId: '', dueDate: '', description: '',
  computation: { start: '', applicableOn: '', rule: { name: '', cat: 'custom', unit: 'day', n: '', from: 'next', skip: true, law: '', desc: '' } }, ...v,
})
const calculationOf = (form) => ({ ...form.computation, rule: { ...form.computation.rule, n: Number(form.computation.rule.n) } })

function DeadlineEditorForm({ form, cases, nodes, preview, confirmed, setConfirmed, conflict, busy, heading, changeForm, changeComputation, changeRule, onPreview, onSave, onReload, onCancel, Evidence }) {
  return h('form', { className: 'juscite-schedule-editor', 'aria-labelledby': heading, onSubmit: onSave, onKeyDown: (e) => { if (e.key === 'Escape' && !busy) onCancel() } },
    h('h2', { id: heading }, form.id ? '修改期限' : '登记期限'),
    h('div', { className: 'juscite-schedule-grid' },
      h(Field, { label: '承办标识', value: form.assignee || '', onChange: (e) => changeForm({ assignee: e.target.value }, false) }),
      h(Field, { label: '承办显示名（自填，未验证）', value: form.assigneeName || '', onChange: (e) => changeForm({ assigneeName: e.target.value }, false) }),
      h(Field, { label: '期限类型', value: form.type || '', onChange: (e) => changeForm({ type: e.target.value }, false) }),
      form.candidate && h(React.Fragment, null, h(Evidence, { row: form.candidate }),
        h('label', null, h('input', { type: 'checkbox', required: true, checked: !!form.sourceConfirmed, onChange: (e) => changeForm({ sourceConfirmed: e.target.checked }, false) }), '已核对来源、起算事件及期间，按下方实际依据预览')),
      h('label', { className: 'wide' }, '期限标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: (e) => changeForm({ title: e.target.value }, false) })),
      h('label', null, '关联案件', h('select', { 'aria-label': '关联案件', value: form.caseId, disabled: !!form.candidate || !!form.origin, onChange: (e) => changeForm({ caseId: e.target.value, nodeId: '' }) }, h('option', { value: '' }, '未关联案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title)))),
      h('label', null, '程序节点', h('select', { 'aria-label': '程序节点', value: form.nodeId, disabled: !form.caseId, onChange: (e) => changeForm({ nodeId: e.target.value }) }, h('option', { value: '' }, '不关联节点'), nodes.map((n) => h('option', { key: n.id, value: n.id }, n.name)))),
      h('label', { className: 'wide' }, '登记方式', h('select', { 'aria-label': '登记方式', value: form.mode, disabled: !!form.candidate, onChange: (e) => changeForm({ mode: e.target.value }) }, h('option', { value: 'manual' }, '按实际通知或已知日期登记'), h('option', { value: 'computed' }, '按已核对规则推算并复核'))),
      form.mode === 'computed' && h(React.Fragment, null,
        h(Field, { label: '国家代码', value: form.computation.country ?? 'CN', onChange: (e) => changeComputation({ country: e.target.value.toUpperCase() }) }),
        h(Field, { label: '地区代码（留空为全国）', value: form.computation.region || '', onChange: (e) => changeComputation({ region: e.target.value || null }) })),
      form.mode === 'manual' ? h('label', null, '到期日', h('input', { required: true, type: 'date', value: form.dueDate, onChange: (e) => changeForm({ dueDate: e.target.value }) })) : h(React.Fragment, null,
        h('label', null, '起算日', h('input', { required: true, type: 'date', value: form.computation.start, onChange: (e) => changeComputation({ start: e.target.value }) })),
        h('label', null, '规则复核适用时点', h('input', { required: true, type: 'date', value: form.computation.applicableOn, onChange: (e) => changeComputation({ applicableOn: e.target.value }) })),
        h('label', null, '规则名称', h('input', { required: true, value: form.computation.rule.name, onChange: (e) => changeRule({ name: e.target.value }) })),
        h('label', null, '期间数值', h('input', { required: true, type: 'number', min: 1, max: 100000, step: 1, value: form.computation.rule.n, onChange: (e) => changeRule({ n: e.target.value }) })),
        h('label', null, '计数单位', h('select', { 'aria-label': '计数单位', value: form.computation.rule.unit, onChange: (e) => changeRule({ unit: e.target.value }) }, h('option', { value: 'day' }, '自然日'), h('option', { value: 'work_day' }, '工作日'))),
        h('label', null, '起算方式', h('select', { 'aria-label': '起算方式', value: form.computation.rule.from, onChange: (e) => changeRule({ from: e.target.value }) }, h('option', { value: 'next' }, '次日起算（起算日不计入）'), h('option', { value: 'same' }, '当日起算（须有适用依据）'))),
        h('label', { className: 'wide' }, '具体期间依据（条文或通知）', h('input', { required: true, value: form.computation.rule.law, onChange: (e) => changeRule({ law: e.target.value }), placeholder: '填写规定该期间数值和起算方式的实际依据' })),
        h('label', { className: 'wide inline' }, h('input', { type: 'checkbox', checked: form.computation.rule.skip !== false, onChange: (e) => changeRule({ skip: e.target.checked }) }), '届满遇非工作日顺延（请核对适用规则）')),
      h('label', { className: 'wide' }, '登记说明', h('textarea', { value: form.description, onChange: (e) => changeForm({ description: e.target.value }, false), rows: 2 }))),
    form.mode === 'computed' && h(React.Fragment, null, button(busy ? '读取与计算中…' : '预览期间计算', onPreview, { disabled: busy }), preview && h(Calculation, { value: preview }),
      preview && h('label', { className: 'juscite-schedule-confirm' }, h('input', { type: 'checkbox', checked: confirmed, onChange: (e) => setConfirmed(e.target.checked) }), '我已核对规则、起算事实、适用时点和日历来源，确认用于本案。')),
    conflict && form.id && button('按当前记录重载表单', onReload),
    h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || (form.mode === 'computed' && (!preview || !confirmed)) }, busy ? '保存中…' : '确认保存期限'), button('取消编辑', onCancel, { disabled: busy })))
}

function DeadlineListAndDetail({ detail, setDetail, data, status, windowMode, caseId, query, cases, page, pages, loading, busy, error, nameOfCase, actions, pick, setStatus, setWindowMode, setCaseId, setQuery, load, setData, setLoading, setPage, onNavigateApplication, setError }) {
  return h(React.Fragment, null,
    detail && h('article', { className: 'juscite-schedule-detail', 'aria-label': '期限详情' },
      h('header', { className: 'juscite-schedule-heading' }, h('h2', null, detail.deadline?.title || detail.legacyEvent?.title), button('收起详情', () => setDetail(null))),
      detail.deadline ? h(React.Fragment, null, h('p', null, `${detail.deadline.dueDate} · ${states[detail.deadline.status]} · ${nameOfCase(detail.deadline.caseId)} · ${detail.deadline.calculation ? '期间推算，经用户确认' : '人工登记，未自动认定法律依据'}`),
        detail.deadline.description && h('p', null, detail.deadline.description), actions(detail.deadline), h(Calculation, { value: detail.deadline.calculation }),
        h('details', null, h('summary', null, `修改与复核历史（${detail.history?.length || 0}）`), detail.history?.map((entry, idx) => h('details', { key: idx, className: 'juscite-schedule-history' }, h('summary', null, `${new Date(entry.at).toLocaleString()} · ${entry.kind} · ${entry.before?.dueDate || '未登记'} → ${entry.after.dueDate}`), h('p', null, `${states[entry.after.status]} · ${entry.after.title}`), h(Calculation, { value: entry.after.calculation })))))
        : h(React.Fragment, null, h('p', null, detail.note), h('p', null, '原日程时间：' + detail.legacyEvent.start), button('在日历查看原日程', () => { if (!onNavigateApplication || onNavigateApplication('hearing-calendar', { sourceId: detail.legacyEvent.id }) === false) setError('日历入口尚未就绪，历史日程保留不变') }))),
    h('div', { className: 'juscite-schedule-filters' },
      h('label', null, '状态筛选', h('select', { 'aria-label': '状态筛选', value: status, onChange: (e) => { pick(setStatus, e.target.value, status); if (e.target.value !== 'queued') setWindowMode('') } }, [['queued', '未完成'], ['done', '已完成'], ['cancelled', '已取消'], ['all', '全部']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', null, '期限窗口', h('select', { 'aria-label': '期限窗口', value: windowMode, onChange: (e) => { pick(setWindowMode, e.target.value, windowMode); if (e.target.value) setStatus('queued') } }, h('option', { value: '' }, '全部日期'), h('option', { value: 'seven' }, '临期（剩余0至7天）'), h('option', { value: 'overdue' }, '已逾期'))),
      h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: (e) => pick(setCaseId, e.target.value, caseId) }, h('option', { value: '' }, '全部案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title)))),
      h('label', null, '搜索期限', h('input', { value: query, onChange: (e) => pick(setQuery, e.target.value, query), placeholder: '标题或说明' })), button('刷新', () => { void load() }, { disabled: loading || busy })),
    h('div', { className: 'juscite-schedule-table-wrap', 'aria-busy': loading || busy }, loading ? h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取期限…') : data?.deadlines.length ? h('table', null,
      h('thead', null, h('tr', null, ['期限 / 登记方式', '到期 / 剩余', '关联案件', '状态', '操作'].map((l) => h('th', { key: l }, l)))),
      h('tbody', null, data.deadlines.map((d) => h('tr', { key: d.id, 'data-deadline-id': d.id },
        h('td', { 'data-label': '期限' }, h('strong', null, d.title), h('small', null, [d.type, d.assignee, d.assigneeName].filter(Boolean).join(' · ')), h('small', null, d.calculation ? '期间推算，经用户确认' : '人工登记')),
        h('td', { 'data-label': '到期 / 剩余', className: d.remainingDays < 0 ? 'error' : '' }, d.dueDate, h('small', null, d.remainingDays === null ? '—' : d.remainingDays < 0 ? `逾期 ${-d.remainingDays} 天` : d.remainingDays === 0 ? '今天到期' : `剩余 ${d.remainingDays} 天`)),
        h('td', { 'data-label': '关联案件' }, nameOfCase(d.caseId)), h('td', { 'data-label': '状态' }, states[d.status]), h('td', { 'data-label': '操作' }, actions(d))))))
      : h('p', { className: 'juscite-schedule-empty' }, error ? '列表暂不可读取，请刷新重试。' : '当前没有符合条件的期限；可登记期限或调整筛选。')),
    h('footer', { className: 'juscite-schedule-footer' }, h('span', null, loading ? '正在读取本页…' : data ? `共 ${data.total} 项 · 第 ${page} / ${pages} 页` : '未能读取列表'),
      h('div', { className: 'juscite-schedule-actions' }, button('上一页', () => { setData(null); setLoading(true); setPage(page - 1) }, { disabled: loading || page <= 1 }), button('下一页', () => { setData(null); setLoading(true); setPage(page + 1) }, { disabled: loading || page >= pages }))))
}

function useDeadlinesNavigation({ navigationTarget, caseId, status, page, setTab, setDetail, setForm, setPreview, setConfirmed, setNotice, setError, setData, setLoading, setCaseId, setStatus, setPage }) {
  useEffect(() => {
    let active = true
    const target = navigationTarget
    if (target?.view === 'case-schedule') setTab('case-schedule')
    if (target?.sourceId) void (async () => {
      try {
        let value
        try { value = await request('/deadlines/item?' + new URLSearchParams({ id: target.sourceId, ...(target.caseId ? { caseId: target.caseId } : {}) })) } catch (f) {
          if (f.status !== 404 || !target.caseId) throw f
          const source = await caseRead(target.caseId), node = source.nodes?.find((r) => r.id === target.sourceId && r.caseId === target.caseId)
          if (!node) throw new Error('所选案件中没有此期限或程序节点，未打开其他案件')
          const linked = await request('/deadlines?' + new URLSearchParams({ caseId: target.caseId, nodeId: node.id, status: 'all' }))
          if (linked.deadlines.length) value = await request('/deadlines/item?id=' + encodeURIComponent(linked.deadlines[0].id))
          else if (active) { setForm(newDeadline({ title: node.name + '期限', caseId: target.caseId, nodeId: node.id })); setPreview(null); setConfirmed(false); setNotice('该程序节点尚未登记期限；请按实际通知或已核对规则填写，不自动沿用工作清单日期。') }
        }
        if (active) { if (value) setDetail(value); if (caseId !== (target.caseId || '') || status !== 'all' || page !== 1) { setData(null); setLoading(true) }; setCaseId(target.caseId || ''); setStatus('all'); setPage(1) }
      } catch (f) { if (active) setError(f.message) }
    })()
    else if (target?.caseId) { if (caseId !== target.caseId) { setData(null); setLoading(true) }; setCaseId(target.caseId); setPage(1) }
    return () => { active = false }
  }, [navigationTarget?.sourceId, navigationTarget?.caseId, navigationTarget?.view])
}

export function DeadlinesPage({ navigationTarget, onNavigateApplication, ScanPanel, Advanced, Evidence, TextToJobPanel } = {}) {
  const [data, setData] = useState(null), [status, setStatus] = useState('queued'), [windowMode, setWindowMode] = useState(''), [caseId, setCaseId] = useState(navigationTarget?.caseId || '')
  const [query, setQuery] = useState(''), [page, setPage] = useState(1), [cases, setCases] = useState([]), [caseError, setCaseError] = useState(''), [nodes, setNodes] = useState([])
  const [form, setForm] = useState(null), [preview, setPreview] = useState(null), [confirmed, setConfirmed] = useState(false), [detail, setDetail] = useState(null)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [conflict, setConflict] = useState(false)
  const [trayEnabled, setTrayEnabled] = useState(() => readTrayEnabled()), [summary, setSummary] = useState(null), [filters, setFilters] = useState({}), [tab, setTab] = useState('deadlines')
  const serial = useRef(0), nodeSerial = useRef(0), heading = useId()
  const nameOfCase = (id) => cases.find((r) => r.id === id)?.title || (id ? '关联案件 · ' + id.slice(-6) : '未关联案件')
  const load = async () => {
    const seq = ++serial.current; setLoading(true)
    try { const v = await request('/deadlines?' + new URLSearchParams({ ...filters, status, window: windowMode, caseId, q: query, page, pageSize: 20 })); if (serial.current === seq) { setData(v); setError(''); reportReminderTrayStatus(Number.isInteger(v?.unviewedCount) ? v.unviewedCount : 0, trayEnabled) } }
    catch (f) { if (serial.current === seq) { setError(f.message); if (f.status === 401) reportReminderTrayStatus(0, false) } } finally { if (serial.current === seq) setLoading(false) }
  }
  const open = async (id) => { const v = await request('/deadlines/item?id=' + encodeURIComponent(id)); setDetail(v); return v }
  const loadSummary = async () => { try { setSummary(await request('/reminders/summary')) } catch { setSummary(null) } }
  useEffect(() => { void loadSummary(); const t = setInterval(() => { if (document.visibilityState !== 'hidden') void loadSummary() }, 30000); return () => clearInterval(t) }, [])
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 30000); return () => { clearInterval(t); serial.current++ } }, [filters, status, windowMode, caseId, query, page])
  useEffect(() => { let a = true; request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then((v) => { if (a) setCases(v.cases || []) }, (f) => { if (a) setCaseError(f.message) }); return () => { a = false } }, [])
  useEffect(() => { const s = ++nodeSerial.current; setNodes([]); if (form?.caseId) caseRead(form.caseId).then((v) => { if (nodeSerial.current === s) { setNodes(v.nodes || []); setCaseError('') } }, (f) => { if (nodeSerial.current === s) setCaseError(f.message) }); return () => { nodeSerial.current++ } }, [form?.caseId])
  useDeadlinesNavigation({ navigationTarget, caseId, status, page, setTab, setDetail, setForm, setPreview, setConfirmed, setNotice, setError, setData, setLoading, setCaseId, setStatus, setPage })
  const run = async (action, msg) => { setBusy(true); setError(''); setNotice(''); setConflict(false); try { const v = await action(); setNotice(msg); return v } catch (f) { setError(f.message); setConflict(f.status === 409); return null } finally { setBusy(false) } }
  const edit = (d) => { setForm(d ? newDeadline({ ...d, expectedRevision: d.revision, caseId: d.caseId || '', nodeId: d.nodeId || '', mode: d.calculation ? 'computed' : 'manual', ...(d.calculation ? { computation: d.calculation.input } : {}) }) : newDeadline({ caseId })); setPreview(null); setConfirmed(false); setError(''); setNotice(''); setConflict(false) }
  const changeForm = (p, rec = true) => { setForm((c) => ({ ...c, ...p })); if (rec) { setPreview(null); setConfirmed(false) } }
  const save = async (e) => {
    e.preventDefault(); if (form.mode === 'computed' && (!preview || !confirmed)) { setError('请先预览并复核当前计算结果'); return }
    const v = await run(() => request('/deadlines/save', { id: form.id, expectedRevision: form.expectedRevision, title: form.title, description: form.description, type: form.type || undefined, assignee: form.assignee, assigneeName: form.assigneeName, candidate: form.candidate, sourceConfirmed: form.sourceConfirmed, caseId: form.caseId, nodeId: form.nodeId, mode: form.mode, dueDate: form.dueDate, ...(form.mode === 'computed' ? { computation: calculationOf(form), confirmed, reviewedDue: preview.result.due, reviewedInput: preview.input, reviewedCalendars: preview.calendars } : {}) }), '期限已保存')
    if (v) { setForm(null); window.dispatchEvent(new Event('juscite-business-facts-changed')); await load(); try { await open(v.deadline.id); if (v.preserved) setNotice('该节点已有期限，已保留原记录；请打开原记录修改或恢复。') } catch (f) { setError('期限已保存；详情重读未完成：' + f.message) } }
  }
  const changeState = (d) => (next) => run(async () => { await request('/deadlines/state', { id: d.id, status: next, expectedRevision: d.revision }); await load(); if (detail?.deadline?.id === d.id) await open(d.id); window.dispatchEvent(new Event('juscite-business-facts-changed')) }, next === 'queued' ? '期限已恢复' : next === 'done' ? '期限已标为完成' : '期限已取消')
  const actions = (d) => h('div', { className: 'juscite-schedule-actions' }, button('详情 / 轨迹', () => run(() => open(d.id), '')), button('编辑', () => edit(d), { disabled: busy }),
    d.status === 'queued' ? button('完成', () => changeState(d)('done'), { disabled: busy }) : button('恢复', () => changeState(d)('queued'), { disabled: busy }),
    d.status === 'queued' && button('取消期限', () => changeState(d)('cancelled'), { disabled: busy }),
    d.caseId && button('关联案件', () => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: d.caseId, ...(d.nodeId ? { sourceId: d.nodeId } : {}) }) === false) setError('关联案件入口暂不可用，保存的期限不变') }, { disabled: busy }))
  const pick = (setter, v, prev) => { if (v === prev && page === 1) return; setData(null); setLoading(true); setter(v); setPage(1) }
  const openReminderTarget = async (entry) => {
    try { await request('/reminders/viewed', { eventId: entry.deadlineId }) } catch (f) { setError('已读回执未落账（保持未查看）：' + f.message) }
    void loadSummary()
    if (!onNavigateApplication || onNavigateApplication('butler-deadlines', { sourceId: entry.deadlineId, ...(entry.caseId ? { caseId: entry.caseId } : {}) }) === false) { try { await open(entry.deadlineId) } catch (f) { setError('期限定位未完成：' + f.message) } }
  }
  const deadlinesPanel = h('section', { className: 'juscite-schedule-page', 'aria-label': '期限管理' },
    h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '期限管理'), h('p', { className: 'muted' }, data ? `当前筛选 ${data.total} 项 · 日期由人工登记或复核确认` : loading ? '正在读取期限…' : '期限汇总暂不可用')),
      h('div', { className: 'juscite-schedule-actions' }, h('label', { className: 'juscite-schedule-tray-toggle' }, h('input', { type: 'checkbox', checked: trayEnabled, onChange: (e) => { const en = Boolean(e.target.checked); setTrayEnabled(en); try { window.localStorage?.setItem(TRAY_ENABLED_STORAGE_KEY, en ? 'true' : 'false') } catch {}; reportReminderTrayStatus(Number.isInteger(data?.unviewedCount) ? data.unviewedCount : 0, en) } }), ' 托盘未读提示'), button('登记期限', () => edit(), { className: 'juscite-schedule-button primary', disabled: busy }))),
    error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
    summary && Number(summary.unviewedCount) > 0 && h('section', { className: 'juscite-schedule-detail', 'aria-label': '提醒摘要', role: 'status' }, h('p', null, `${summary.unviewedCount} 条未查看 · ${summary.deadlineCount} 个期限`),
      h('div', { className: 'juscite-schedule-actions' }, (summary.deadlines || []).map((en) => button(`${en.title || en.deadlineId}（${en.count} 条未查看）`, () => { void openReminderTarget(en) }, { key: en.deadlineId, disabled: busy })), button('只看概览', () => { void loadSummary() }, { disabled: busy }))),
    h(ScanPanel, { cases, accept: (row) => { setForm(newDeadline({ caseId: row.caseId, candidate: row, title: row.title, description: row.quote, mode: 'computed' })); setPreview(null); setConfirmed(false); setError(''); setDetail(null) } }),
    detail?.deadline?.origin && h('article', null, h('p', null, detail.deadline.stale ? '来源已变化（stale），保留已登记日期，请人工核对' : '已复读登记来源'), h(Evidence, { row: detail.deadline.origin })),
    h(Advanced, { filters, change: (v) => pick(setFilters, v, filters), path: '/deadlines', params: { status, window: windowMode, caseId, q: query } }),
    caseError && h('p', { className: 'muted' }, '案件或节点清单暂不可读取：' + caseError),
    form && h(DeadlineEditorForm, { form, cases, nodes, preview, confirmed, setConfirmed, conflict, busy, heading, changeForm, changeComputation: (p) => changeForm({ computation: { ...form.computation, ...p } }), changeRule: (p) => changeForm({ computation: { ...form.computation, rule: { ...form.computation.rule, ...p } } }), onPreview: () => run(async () => { const v = await request('/deadlines/preview', { ...calculationOf(form), caseId: form.caseId, nodeId: form.nodeId }); setPreview(v.calculation); setConfirmed(false) }, '已取得当前预览，请核对后确认保存'), onSave: save, onReload: () => run(async () => edit((await request('/deadlines/item?id=' + encodeURIComponent(form.id))).deadline), '已重载，请重新核对'), onCancel: () => setForm(null), Evidence }),
    h(DeadlineListAndDetail, { detail, setDetail, data, status, windowMode, caseId, query, cases, page, pages: Math.max(1, Math.ceil((data?.total || 0) / 20)), loading, busy, error, nameOfCase, actions, pick, setStatus, setWindowMode, setCaseId, setQuery, load, setData, setLoading, setPage, onNavigateApplication, setError }))
  return h(React.Fragment, null,
    h('div', { className: 'juscite-calendar-tabs', role: 'tablist', 'aria-label': '期限与定时任务' },
      button('期限管理', () => setTab('deadlines'), { role: 'tab', 'aria-selected': tab === 'deadlines' }),
      button('办案日程', () => setTab('case-schedule'), { role: 'tab', 'aria-selected': tab === 'case-schedule' }),
      button('定时任务', () => setTab('jobs'), { role: 'tab', 'aria-selected': tab === 'jobs' })),
    tab === 'jobs' ? h(ScheduledJobsTab, { TextToJobPanel }) : tab === 'case-schedule' ? h(CaseScheduleTab, { caseId, cases, nameOfCase, onNavigateApplication, setCaseId }) : deadlinesPanel)
}
