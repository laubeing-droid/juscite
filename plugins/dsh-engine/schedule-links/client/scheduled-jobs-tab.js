/* P08-W01：用户级定时 LLM 任务子页签。 */
import React from 'react'
import { button, h, request } from './client-shared.js'

const { useState, useEffect, useRef } = React
const jobKinds = [['manual', '手动运行'], ['at', '一次性'], ['interval', '固定间隔'], ['daily', '每天'], ['cron', 'Cron 表达式']]
const jobStatusLabels = { idle: '未运行', queued: '排队中', running: '运行中', cancelling: '取消中', completed: '已完成', failed: '失败', cancelled: '已取消', error: '错误' }
const newClientRunId = () => 'ui-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
const blankJob = (v) => ({ id: '', revision: 0, title: '', prompt: '', workspaceRoot: '', modelId: '', mode: 'agent', kind: 'manual', at: '', everyMinutes: 60, anchorAt: '', hour: 9, minute: 0, timeZone: 'Asia/Shanghai', expression: '0 9 * * *', enabled: true, ...v })
const formField = (label, input, wide) => h('label', { className: wide ? 'wide' : undefined }, label, input)

function jobScheduleFromForm(form) {
  if (form.kind === 'manual') return { kind: 'manual' }
  if (form.kind === 'at') return { kind: 'at', at: new Date(form.at).toISOString() }
  if (form.kind === 'interval') return { kind: 'interval', everyMinutes: Number(form.everyMinutes), anchorAt: form.anchorAt ? new Date(form.anchorAt).toISOString() : new Date().toISOString() }
  if (form.kind === 'daily') return { kind: 'daily', hour: Number(form.hour), minute: Number(form.minute), timeZone: form.timeZone }
  return { kind: 'cron', expression: form.expression, timeZone: form.timeZone }
}

function jobToForm(job) {
  return blankJob({
    id: job.id, revision: job.revision, title: job.title, prompt: job.prompt, workspaceRoot: job.workspaceRoot, modelId: job.modelId,
    mode: job.mode || 'agent', kind: job.schedule?.kind || 'manual',
    ...(job.schedule?.kind === 'at' ? { at: job.schedule.at ? job.schedule.at.slice(0, 16) : '' } : {}),
    ...(job.schedule?.kind === 'interval' ? { everyMinutes: job.schedule.everyMinutes || 60 } : {}),
    ...(job.schedule?.kind === 'daily' ? { hour: job.schedule.hour ?? 9, minute: job.schedule.minute ?? 0, timeZone: job.schedule.timeZone || 'Asia/Shanghai' } : {}),
    ...(job.schedule?.kind === 'cron' ? { expression: job.schedule.expression || '0 9 * * *', timeZone: job.schedule.timeZone || 'Asia/Shanghai' } : {}),
  })
}

function JobEditorForm({ form, models, busy, setForm, onSave }) {
  const set = (k, v) => setForm((c) => ({ ...c, [k]: v }))
  return h('form', { className: 'juscite-schedule-editor', onSubmit: onSave, onKeyDown: (e) => { if (e.key === 'Escape' && !busy) setForm(null) } },
    h('h2', null, form.id ? '修改定时任务' : '新建定时任务'),
    h('div', { className: 'juscite-schedule-grid' },
      formField('任务标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: (e) => set('title', e.target.value) })),
      formField('模型', h('select', { 'aria-label': '模型', required: true, value: form.modelId, onChange: (e) => set('modelId', e.target.value) },
        h('option', { value: '' }, models.length ? '请选择模型目录中的模型' : '模型目录读取中…'), models.map((id) => h('option', { key: id, value: id }, id)))),
      formField('工作区目录', h('input', { required: true, value: form.workspaceRoot, onChange: (e) => set('workspaceRoot', e.target.value), placeholder: '本机工作区绝对路径' })),
      formField('对话方式', h('select', { 'aria-label': '对话方式', value: form.mode, onChange: (e) => set('mode', e.target.value) }, h('option', { value: 'agent' }, '智能体'), h('option', { value: 'plan' }, '计划'))),
      formField('每轮提示词', h('textarea', { required: true, rows: 3, value: form.prompt, onChange: (e) => set('prompt', e.target.value) }), true),
      formField('运行节奏', h('select', { 'aria-label': '运行节奏', value: form.kind, onChange: (e) => set('kind', e.target.value) }, jobKinds.map(([v, l]) => h('option', { key: v, value: v }, l)))),
      form.kind === 'at' && formField('一次性时间', h('input', { required: true, type: 'datetime-local', value: form.at, onChange: (e) => set('at', e.target.value) })),
      form.kind === 'interval' && formField('间隔分钟', h('input', { required: true, type: 'number', min: 1, step: 1, value: form.everyMinutes, onChange: (e) => set('everyMinutes', e.target.value) })),
      form.kind === 'daily' && h(React.Fragment, null,
        formField('每天点（0-23）', h('input', { required: true, type: 'number', min: 0, max: 23, step: 1, value: form.hour, onChange: (e) => set('hour', e.target.value) })),
        formField('每天分（0-59）', h('input', { required: true, type: 'number', min: 0, max: 59, step: 1, value: form.minute, onChange: (e) => set('minute', e.target.value) })),
        formField('时区（IANA，存定后不随系统区漂移）', h('input', { required: true, value: form.timeZone, onChange: (e) => set('timeZone', e.target.value), placeholder: 'Asia/Shanghai' }), true)),
      form.kind === 'cron' && h(React.Fragment, null,
        formField('Cron 表达式（五个数字字段）', h('input', { required: true, value: form.expression, onChange: (e) => set('expression', e.target.value), placeholder: '0 9 * * *' })),
        formField('时区（IANA，存定后不随系统区漂移）', h('input', { required: true, value: form.timeZone, onChange: (e) => set('timeZone', e.target.value), placeholder: 'Asia/Shanghai' }), true))),
    h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '保存中…' : '保存定时任务'), button('取消编辑', () => setForm(null), { disabled: busy })))
}

function JobDetailPanel({ detail, onClose }) {
  return h('article', { className: 'juscite-schedule-detail', 'aria-label': '任务详情' },
    h('header', { className: 'juscite-schedule-heading' }, h('h2', null, detail.job?.title), button('收起详情', onClose)),
    h('p', { className: 'muted' }, `模型 ${detail.job?.modelId || '未登记'} · ${detail.job?.workspaceRoot || ''} · 会话状态 ${detail.runtimeStatus || '—'}`),
    (detail.runs || []).length === 0 ? h('p', { className: 'muted' }, '还没有运行记录。')
      : h('table', null, h('thead', null, h('tr', null, ['开始时间', '触发', '状态', '真实结果 / 错误', '会话'].map((l) => h('th', { key: l }, l)))),
        h('tbody', null, detail.runs.map((row) => h('tr', { key: row.id },
          h('td', { 'data-label': '开始时间' }, row.startedAt ? new Date(row.startedAt).toLocaleString('zh-CN') : '—'),
          h('td', { 'data-label': '触发' }, row.triggerKind === 'manual' ? '手动' : '到点'),
          h('td', { 'data-label': '状态' }, jobStatusLabels[row.status] || row.status),
          h('td', { 'data-label': '真实结果 / 错误' }, row.errorMessage ? h('span', { className: 'error' }, row.errorMessage) : row.resultSummary || '—'),
          h('td', { 'data-label': '会话' }, row.threadId || '—'))))))
}

function JobsTable({ jobs, loading, busy, error, onDetail, onEdit, onPause, onEnable, onRunNow, onCancel, onCopy }) {
  if (loading) return h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取定时任务…')
  if (!jobs.length) return h('p', { className: 'juscite-schedule-empty' }, error ? '列表暂不可读取，请刷新重试。' : '还没有定时任务；点击右上角「新建定时任务」创建。')
  return h('table', null,
    h('thead', null, h('tr', null, ['任务 / 节奏', '下次运行', '最近状态 / 结果', '版本', '操作'].map((l) => h('th', { key: l }, l)))),
    h('tbody', null, jobs.map((job) => h('tr', { key: job.id, 'data-job-id': job.id },
      h('td', { 'data-label': '任务 / 节奏' }, h('strong', null, job.title), h('small', null, (jobKinds.find(([k]) => k === job.schedule?.kind)?.[1] || job.schedule?.kind || '?') + (job.enabled ? ' · 启用中' : ' · 已暂停'))),
      h('td', { 'data-label': '下次运行' }, job.nextRunAt || '—', h('small', null, job.nextRunAt ? new Date(job.nextRunAt).toLocaleString('zh-CN') : job.schedule?.kind === 'manual' ? '手动触发' : job.enabled ? '待计算' : '已暂停')),
      h('td', { 'data-label': '最近状态 / 结果' }, h('small', null, jobStatusLabels[job.lastStatus] || job.lastStatus), job.lastMessage ? h('div', { className: 'muted' }, job.lastMessage) : null),
      h('td', { 'data-label': '版本' }, job.revision),
      h('td', { 'data-label': '操作' }, h('div', { className: 'juscite-schedule-actions' },
        button('详情', () => onDetail(job), { disabled: busy }), button('编辑', () => onEdit(job), { disabled: busy }),
        job.enabled ? button('暂停', () => onPause(job), { disabled: busy }) : button('启用', () => onEnable(job), { disabled: busy }),
        button('立即运行', () => onRunNow(job), { disabled: busy }),
        ['queued', 'running', 'cancelling'].includes(job.lastStatus) ? button('取消在途', () => onCancel(job), { disabled: busy }) : null,
        job.lastThreadId ? button('复制会话 ID', () => onCopy(job), { disabled: busy }) : null))))))
}

export function ScheduledJobsTab({ TextToJobPanel }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null), [models, setModels] = useState([]), [modelError, setModelError] = useState(''), [detail, setDetail] = useState(null)
  const serial = useRef(0)
  const load = async () => {
    const seq = ++serial.current
    try { const v = await request('/scheduled-jobs/list'); if (seq === serial.current) { setData(v); setError('') } }
    catch (f) { if (seq === serial.current) { setData(null); setError(f.message) } } finally { if (seq === serial.current) setLoading(false) }
  }
  const run = async (work, msg) => { setBusy(true); setError(''); setNotice(''); try { const v = await work(); if (msg) setNotice(msg); return v } catch (f) { setError(f.message); return null } finally { setBusy(false) } }
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 5000); return () => { clearInterval(t); serial.current++ } }, [])
  useEffect(() => { const onErr = (e) => { if (e?.detail) setError('定时任务会话接通失败：' + e.detail) }; window.addEventListener('juscite-schedule-jobs-admit-error', onErr); return () => window.removeEventListener('juscite-schedule-jobs-admit-error', onErr) }, [])
  useEffect(() => { let live = true; request('/v1/runtime/models', undefined, true).then((v) => { if (live) setModels(Array.isArray(v?.catalog?.entries) ? v.catalog.entries : []) }, (f) => { if (live) setModelError(f.message) }); return () => { live = false } }, [])
  const save = async (e) => {
    e.preventDefault()
    const v = await run(() => request(form.id ? '/scheduled-jobs/update' : '/scheduled-jobs/create', { ...(form.id ? { id: form.id, expectedRevision: form.revision } : {}), title: form.title, prompt: form.prompt, workspaceRoot: form.workspaceRoot, modelId: form.modelId, mode: form.mode, schedule: jobScheduleFromForm(form), enabled: form.enabled !== false }), form.id ? '定时任务已保存，新节奏从现在起算' : '定时任务已创建')
    if (v) { setForm(null); await load() }
  }
  const edit = (job) => { setForm(job ? jobToForm(job) : blankJob()); setError(''); setNotice('') }
  const cancelInFlight = async (job) => {
    const t = await run(() => request('/scheduled-jobs/get?id=' + encodeURIComponent(job.id)), '')
    if (!t) return
    const inFlight = (t.runs || []).find((r) => ['queued', 'running', 'cancelling'].includes(r.status))
    if (!inFlight) { setNotice('该任务没有在途回合'); return }
    await run(() => request('/scheduled-jobs/cancel-run', { runId: inFlight.id }), '已请求中断当前回合；等待真实终态后标记'); await load()
  }
  return h('section', { className: 'juscite-schedule-page', 'aria-label': '定时任务' },
    h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '定时任务'), h('p', { className: 'muted' }, data ? `共 ${data.total} 项 · 执行需要 Juscite 正在运行且已登录；关程序不执行${data.runtimeStatus === 'auth_paused' ? ' · 登录已暂停，重新登录后自动恢复' : ''}` : loading ? '正在读取定时任务…' : '定时任务汇总暂不可用')),
      h('div', { className: 'juscite-schedule-actions' }, button('新建定时任务', () => edit(), { className: 'juscite-schedule-button primary', disabled: busy }))),
    h(TextToJobPanel, { models, onCreated: load }),
    data?.runtimeStatus === 'auth_paused' && h('p', { role: 'status', className: 'notice' }, '后台登录已暂停（401/403）：已停发新任务；重新进入应用登录后将自动补最近一轮。'),
    error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
    modelError && h('p', { className: 'muted' }, '模型目录暂不可读取：' + modelError),
    form && h(JobEditorForm, { form, models, busy, setForm, onSave: save }),
    h('div', { className: 'juscite-schedule-table-wrap', 'aria-busy': loading || busy }, h(JobsTable, {
      jobs: data?.items || [], loading, busy, error, onEdit: edit, onCancel: cancelInFlight,
      onDetail: async (job) => { const v = await run(() => request('/scheduled-jobs/get?id=' + encodeURIComponent(job.id)), ''); if (v) { setDetail((c) => (c?.job?.id === job.id ? null : v)); await load() } },
      onPause: (job) => run(async () => { await request('/scheduled-jobs/pause', { id: job.id, expectedRevision: job.revision }); await load() }, '已暂停：到点不再开新轮，进行中的一轮不中断'),
      onEnable: (job) => run(async () => { await request('/scheduled-jobs/update', { id: job.id, expectedRevision: job.revision, enabled: true }); await load() }, '已启用，下次运行时间已重算'),
      onRunNow: (job) => run(async () => { await request('/scheduled-jobs/run', { id: job.id, expectedRevision: job.revision, clientRunId: newClientRunId() }); await load() }, '已发起本轮运行；真实结果回填后显示'),
      onCopy: (job) => run(async () => { await navigator.clipboard.writeText(job.lastThreadId) }, '会话 ID 已复制；可在对话列表中查找该会话'),
    })),
    detail && h(JobDetailPanel, { detail, onClose: () => setDetail(null) }))
}
