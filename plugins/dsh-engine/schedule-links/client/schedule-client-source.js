/* The existing schedule owner presents reviewed deadlines and, subsequently, hearings. */
import React from 'react'
import { Field, button, h, request } from './client-shared.js'
import { DeadlinesPage } from './deadlines-page.js'
import { HearingCalendarPage } from './hearing-calendar.js'

const { useState, useEffect, useRef } = React
const toLocalInput = (iso) => {
  const d = new Date(iso), pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function TextToJobPanel({ models, onCreated }) {
  const [text, setText] = useState(''), [parsed, setParsed] = useState(null), [drafts, setDrafts] = useState([])
  const [created, setCreated] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const editDraft = (idx, patch) => setDrafts((c) => c.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  const parse = async (e) => {
    e.preventDefault(); setBusy(true); setError(''); setNotice(''); setCreated({})
    try {
      const value = await request('/jobs/prepare-from-text', { text })
      setParsed(value)
      setDrafts((value.candidates || []).map((c) => ({ title: c.title, dueAtLocal: c.dueAt ? toLocalInput(c.dueAt) : '', workspaceRoot: '', modelId: '' })))
      if (!(value.candidates || []).length) setNotice((value.ambiguities || []).join(' ') || '未从文本解析出任务候选。')
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const confirmJob = async (idx) => {
    const draft = drafts[idx] || {}
    if (!draft.title?.trim() || !draft.modelId || !draft.workspaceRoot.trim()) { setError('请先补全任务目标、模型与工作区目录，再确认建单'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const value = await request('/scheduled-jobs/create', {
        title: draft.title, prompt: draft.title, workspaceRoot: draft.workspaceRoot.trim(), modelId: draft.modelId, mode: 'agent',
        schedule: draft.dueAtLocal ? { kind: 'at', at: new Date(draft.dueAtLocal).toISOString() } : { kind: 'manual' },
      })
      const job = value.job || {}
      setCreated((c) => ({ ...c, [idx]: job }))
      setNotice('已建单：' + job.id + ' · 下次运行 ' + (job.nextRunAt ? new Date(job.nextRunAt).toLocaleString('zh-CN') : '手动节奏，无下次运行'))
      onCreated?.()
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const candidates = parsed?.candidates || []
  return h('section', { className: 'juscite-schedule-detail', 'aria-label': '从文本建任务（候选确认后才建单）' },
    h('h2', null, '从文本建任务'),
    h('p', { className: 'muted' }, '粘贴一句带时间/范围/目标任务的话；先生成可编辑候选，歧义时间保待填（高亮），逐条确认后才真正建单；准备过程零模型外写、零自动提交。'),
    h('form', { onSubmit: parse },
      h('textarea', { required: true, rows: 2, value: text, onChange: (e) => setText(e.target.value), 'aria-label': '待解析任务文本', placeholder: '例：下周三 10 点提醒我提交答辩', style: { width: '100%', maxWidth: 880 } }),
      h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || !text.trim() }, busy ? '解析中…' : '生成候选'))),
    error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
    (parsed?.ambiguities || []).length > 0 && candidates.length > 0 && h('ul', { className: 'muted' }, parsed.ambiguities.map((l, i) => h('li', { key: i }, l))),
    candidates.length ? h('ol', null, candidates.map((c, idx) => {
      const draft = drafts[idx] || {}, receipt = created[idx]
      return h('li', { key: idx, 'data-candidate-index': idx },
        h('div', { className: 'juscite-schedule-grid' },
          h('label', null, '任务目标（可编辑）', h('input', { value: draft.title || '', onChange: (e) => editDraft(idx, { title: e.target.value }) })),
          h('label', null, '运行时间', h('input', { type: 'datetime-local', className: c.dueAt ? undefined : 'juscite-schedule-due-pending', value: draft.dueAtLocal || '', 'aria-label': c.dueAt ? '运行时间' : '运行时间（待填）', placeholder: c.dueAt ? '' : '时间待填：人工确认后选择', onChange: (e) => editDraft(idx, { dueAtLocal: e.target.value }) })),
          h('label', null, '模型', h('select', { 'aria-label': '模型', value: draft.modelId || '', onChange: (e) => editDraft(idx, { modelId: e.target.value }) }, h('option', { value: '' }, models.length ? '请选择模型' : '模型目录读取中…'), models.map((id) => h('option', { key: id, value: id }, id)))),
          h('label', null, '工作区目录', h('input', { value: draft.workspaceRoot || '', placeholder: '本机工作区绝对路径', onChange: (e) => editDraft(idx, { workspaceRoot: e.target.value }) }))),
        h('p', { className: 'muted' }, '识别片段：' + (c.range || '—') + ' · 置信：' + (c.confidence === 'high' ? '高（日期与时点明确）' : '低（待人工确认）')),
        receipt ? h('p', { role: 'status', className: 'notice', 'data-created-job-id': receipt.id }, '已建单：' + receipt.id + ' · 下次运行 ' + (receipt.nextRunAt ? new Date(receipt.nextRunAt).toLocaleString('zh-CN') : '手动节奏，无下次运行'))
          : h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'button', className: 'juscite-schedule-button primary', disabled: busy || !draft.title?.trim() || !draft.modelId || !draft.workspaceRoot?.trim(), onClick: () => { void confirmJob(idx) } }, busy ? '建单中…' : '确认建单')))
    })) : null)
}

function Advanced({ filters, change, path, params }) {
  const [error, setError] = useState('')
  async function download() {
    try {
      const rows = []
      for (let page = 1; ; page++) {
        const result = await request(path + '?' + new URLSearchParams({ ...params, ...filters, page, pageSize: 100, export: 1 }))
        const chunk = result[path.slice(1)]
        rows.push(...chunk)
        if (rows.length >= result.total) break
        if (!chunk.length) throw Error('列表已变化，请重新导出')
      }
      if (!rows.length) throw Error('没有有权导出的匹配记录')
      const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a'); link.download = '已筛选日程.json'; link.href = url; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000); setError('')
    } catch (e) { setError(e.message) }
  }
  return h('div', { className: 'juscite-schedule-grid' },
    ...[['from', '起始日'], ['to', '截至日'], ['assignee', '承办标识'], ['type', '类型（多项用逗号隔开）']].map(([k, l]) =>
      h(Field, { key: k, label: l, type: ['from', 'to'].includes(k) ? 'date' : 'text', value: filters[k] || '', onChange: (e) => change({ ...filters, [k]: e.target.value.replaceAll('，', ',') }) })),
    button('导出筛选结果', download), error && h('p', { role: 'alert' }, error))
}

function Evidence({ row }) {
  const [context, update] = useState(null)
  const locate = async () => {
    try { update({ row, value: await request('/deadlines/extract/start', { caseId: row.caseId, locate: row }) }) } catch (e) { update({ row, error: e.message }) }
  }
  return h('div', { style: { overflowWrap: 'anywhere' } },
    h('strong', null, row.title + ' · ' + (row.date || '待核')),
    h('p', null, [row.assetKey, row.start, row.ruleVersion, row.basis, row.period, row.trigger, row.reason].filter(Boolean).join(' · ')),
    row.quote && h('details', null, h('summary', null, `${row.materialId} · ${row.revision} · 第${row.page}页 · 第${row.segment}段 · 字符 ${row.offset}–${row.end}`),
      h('blockquote', null, row.quote), button('复读原页上下文', locate),
      context?.row === row && (context.error ? h('p', { role: 'alert' }, context.error) : h('p', null, context.value.before, h('mark', null, context.value.quote), context.value.after))))
}

function ScanPlanView({ plan, rows, active, preservation, model, setModel, allow, setAllow, busy, checked, tick, accept, store, onNextBatch }) {
  const candidates = rows.flatMap((r) => r.candidates || []), valid = candidates.filter((r) => r.date && !r.release)
  return h(React.Fragment, null,
    h('p', null, `按批处理，每批最多 80 段、正文约 11000 字符。已读 ${plan.pages} 页 / ${plan.segments} 段 · ${rows.length}/${plan.batchCount} 批${active ? ' · 处理中 ' + active : ''} · 跳过 ${rows.reduce((n, r) => n + (r.skipped?.length || 0), 0)} 段`),
    h('details', null, h('summary', null, plan.partial ? '覆盖不完整，请核对缺页或失效来源' : '本次范围仅含已发布材料'), plan.documents.map((v) => h('p', { key: v.materialId }, v.title + ' · ' + v.revision)), plan.missing.map((v, i) => h('p', { key: i }, v.materialId + ' · ' + v.reason + ' ' + (v.page || '')))),
    rows.some((r) => r.skipped?.length > 0) && h('details', null, h('summary', null, '部分材料失效，需重新扫描'), rows.flatMap((r) => r.skipped || []).map((v, i) => h('p', { key: i }, `${v.materialId} · ${v.revision} · 第${v.page}页 · 第${v.segment}段`))),
    !preservation && rows.length < plan.batchCount && h('div', null,
      h(Field, { label: '已配置模型标识', value: model, disabled: busy, onChange: (e) => { setModel(e.target.value); setAllow(false) } }),
      h('label', null, h('input', { type: 'checkbox', checked: allow, disabled: busy, onChange: (e) => setAllow(e.target.checked) }), '我确认有权将下一批预筛摘录发送给所选模型'),
      button('提取下一批', onNextBatch, { disabled: busy || !allow || !model })),
    preservation && valid.length > 0 && h('div', null, button('选中可登记项', () => tick(valid), { disabled: busy }), button('已核对原件，登记所选 ' + checked.length + ' 项', () => store(checked), { disabled: busy || !checked.length })),
    candidates.map((r, i) => h('article', { key: i }, h(Evidence, { row: r }),
      !preservation ? button('带入预览', () => accept(r), { disabled: busy || r.unlocated }) : r.date && (
        r.release ? button('核对解除记录', () => store([r]), { disabled: busy }) : h('label', null, h('input', { type: 'checkbox', disabled: busy, checked: checked.includes(r), onChange: (e) => tick(e.target.checked ? [...checked, r] : checked.filter((v) => v !== r)) }), '登记此项')))))
}

function ScanPanel({ cases, preservation = false, accept }) {
  const [opened, setOpen] = useState(false), [caseId, pick] = useState(''), [items, setItems] = useState([]), [materialId, select] = useState('')
  const [model, setModel] = useState(''), [plan, setPlan] = useState(null), [rows, setRows] = useState([]), [message, note] = useState('')
  const [busy, working] = useState(false), [checked, tick] = useState([]), [active, setActive] = useState(null), [allow, setAllow] = useState(false)
  const seq = useRef(0), stop = useRef(false), current = useRef(null), mode = preservation ? 'preservation' : 'extract'
  const halt = () => { stop.current = true; if (current.current) request('/deadlines/extract/batch', { ...current.current, cancel: true }).catch((e) => note(e.message)) }
  useEffect(() => () => { seq.current++; halt() }, [])
  const run = async (action) => { const id = ++seq.current; note(''); working(true); stop.current = false; try { await action(id) } catch (e) { if (id === seq.current) note(e.message) } finally { if (id === seq.current) { working(false); setActive(null); current.current = null } } }
  const clear = () => { setRows([]); setPlan(null); tick([]); setAllow(false); note('') }
  const process = async (value, prev) => {
    let results = prev.filter((r) => r.status === 'done' || r.candidates); setRows(results)
    for (let batchId = 1; batchId <= value.batchCount && !stop.current; batchId++) {
      if (results.some((r) => r.batchId === batchId)) continue
      current.current = { caseId, scanId: value.scanId, batchId }; setActive(batchId); if (!preservation) setAllow(false)
      results = [...results, await request('/deadlines/extract/batch', { ...current.current, model, allowOutbound: allow })]; setRows(results)
      if (!preservation) break
    }
    setAllow(false)
  }
  const begin = (resume) => { clear(); void run(async () => { const v = await request('/deadlines/extract/start', { caseId, mode, materialId, resume }); setPlan(v); if (preservation) await process(v, v.results || []); else setRows((v.results || []).filter((r) => r.status === 'done')) }) }
  const store = (selected) => run(async () => {
    let n = 0
    for (const row of selected) {
      if (stop.current) break
      const data = { caseId, mode: 'manual', title: row.title, dueDate: row.date, type: '保全', candidate: row, sourceConfirmed: true }
      if (row.release) {
        const matches = (await request('/deadlines?' + new URLSearchParams({ caseId, type: '保全', pageSize: 100 }))).deadlines.filter((v) => v.origin?.assetKey === row.assetKey)
        if (matches.length !== 1) throw Error('请先在期限页确认唯一关联的保全记录')
        const v = matches[0]
        if (!window.confirm(`确认解除 ${v.title}（${v.dueDate}）并取消该条期限？`)) return
        Object.assign(data, { releaseId: v.id, releaseRevision: v.revision })
      }
      const res = await request('/deadlines/save', data)
      n++; note(`已处理 ${n} 项，最近一项 ${res.deadline.id}${res.preserved ? ' · 已保留原登记，请核对是否过期' : ''}`)
      window.dispatchEvent(new Event('juscite-business-facts-changed'))
    }
    tick([])
  })
  return h('section', { className: 'juscite-schedule-detail' },
    button(preservation ? '保全到期推算' : '从材料提取期限', () => setOpen(!opened), { 'aria-expanded': opened, disabled: busy }),
    opened && h(React.Fragment, null,
      h('p', null, '仅供复核。请核对原件、起算事实、期限与适用依据，法律效力未知。'),
      h('label', null, '扫描案件', h('select', { disabled: busy, value: caseId, onChange: (e) => { clear(); pick(e.target.value); select(''); setItems([]); if (e.target.value && preservation) void run(async () => setItems((await request('/deadlines/extract/start', { caseId: e.target.value, list: true })).items)) } }, h('option', { value: '' }, '请选择案件'), cases.map((v) => h('option', { key: v.id, value: v.id }, v.title)))),
      preservation && h('label', null, '裁定材料', h('select', { disabled: busy, value: materialId, onChange: (e) => { clear(); select(e.target.value) } }, h('option', { value: '' }, '请选择材料'), items.map((v) => h('option', { key: v.document, value: v.document }, v.title)))),
      button('本机扫描', () => begin(false), { disabled: busy || !caseId || (preservation && !materialId) }),
      button('恢复上次批次', () => begin(true), { disabled: busy || !caseId }), busy && button('停止处理', halt),
      message && h('p', { role: 'status' }, message),
      plan && h(ScanPlanView, { plan, rows, active, preservation, model, setModel, allow, setAllow, busy, checked, tick, accept, store, onNextBatch: () => run(() => process(plan, rows)) })))
}

const css = `
  .juscite-schedule-page{max-width:1260px;padding:24px;color:var(--ds-text)}.juscite-schedule-heading{display:flex;justify-content:space-between;align-items:center;gap:14px}.juscite-schedule-heading h1{font-size:22px;margin:0}.juscite-schedule-heading h2{font-size:17px;margin:0}.juscite-schedule-page .muted{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-schedule-page .error{color:var(--ds-danger);font-size:13px}.juscite-schedule-page .notice{color:var(--ds-accent);font-size:13px}.juscite-schedule-button{font:inherit;cursor:pointer;padding:7px 10px;min-height:34px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card)}.juscite-schedule-button:disabled{opacity:.5;cursor:default}.juscite-schedule-button.primary{color:var(--ds-accent-foreground,#fff);background:var(--ds-accent);border-color:var(--ds-accent)}.juscite-schedule-button:hover:not(:disabled){background:var(--ds-surface-hover)}.juscite-schedule-button.primary:hover:not(:disabled){filter:brightness(.95);background:var(--ds-accent)}
  .juscite-schedule-editor,.juscite-schedule-detail{border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);padding:18px;margin:18px 0}.juscite-schedule-editor h2{font-size:17px;margin:0 0 16px}.juscite-schedule-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:880px}.juscite-schedule-grid label,.juscite-schedule-filters label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}.juscite-schedule-grid .wide{grid-column:1/-1}.juscite-schedule-grid label.inline{flex-direction:row;align-items:center}.juscite-schedule-page input,.juscite-schedule-page select,.juscite-schedule-page textarea{font:inherit;padding:8px 10px;min-height:36px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);max-width:100%}.juscite-schedule-page input[type=checkbox]{min-height:0}.juscite-schedule-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.juscite-schedule-confirm{display:flex;align-items:center;gap:8px;margin:14px 0;font-size:13px}.juscite-schedule-filters{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:20px 0 14px}.juscite-schedule-filters label{min-width:135px}.juscite-schedule-calculation{margin:16px 0;padding:14px;background:var(--ds-accent-soft);border-radius:6px;font-size:13px;line-height:1.7}.juscite-schedule-calculation h3{margin:0 0 10px;font-size:16px}.juscite-schedule-calculation p{margin:7px 0}.juscite-schedule-calculation small{display:block;color:var(--ds-text-muted)}.juscite-schedule-calculation a{color:var(--ds-accent)}.juscite-schedule-history{padding:10px 0;border-top:1px solid var(--ds-border)}.juscite-schedule-page summary{cursor:pointer;line-height:1.8;font-size:13px}
  .juscite-schedule-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-schedule-page table{border-collapse:collapse;width:100%;font-size:13px;min-width:760px}.juscite-schedule-page th,.juscite-schedule-page td{text-align:left;vertical-align:top;padding:13px 12px;border-bottom:1px solid var(--ds-border-muted)}.juscite-schedule-page th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-schedule-page tr:last-child td{border-bottom:0}.juscite-schedule-page td small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-schedule-page td .juscite-schedule-actions{margin:0;min-width:210px}.juscite-schedule-page td button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-schedule-empty{padding:28px 16px;text-align:center;color:var(--ds-text-muted);font-size:13px}.juscite-schedule-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--ds-text-muted);font-size:12px;padding-top:4px}.juscite-schedule-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
  @media(max-width:640px){.juscite-schedule-page{padding:16px}.juscite-schedule-heading{align-items:flex-start}.juscite-schedule-grid{grid-template-columns:1fr}.juscite-schedule-grid .wide{grid-column:auto}.juscite-schedule-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-schedule-filters label{min-width:0}.juscite-schedule-page table{min-width:0}.juscite-schedule-page thead{display:none}.juscite-schedule-page tr{display:block;border-bottom:1px solid var(--ds-border);padding:10px 12px}.juscite-schedule-page td{display:block;padding:5px 0;border:0}.juscite-schedule-page td:before{content:attr(data-label);display:inline-block;min-width:85px;font-size:11px;color:var(--ds-text-muted)}.juscite-schedule-page td small{display:inline-block;margin:0 0 0 8px}.juscite-schedule-page td .juscite-schedule-actions{min-width:0;margin-top:5px}}
  .juscite-schedule-due-pending{border-color:var(--ds-accent);background:var(--ds-accent-soft);box-shadow:inset 0 0 0 1px var(--ds-accent)}
  .juscite-calendar-page{max-width:1540px}.juscite-calendar-clock{font-size:22px;font-variant-numeric:tabular-nums;white-space:nowrap;letter-spacing:1px}.juscite-calendar-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:18px 0}.juscite-calendar-toolbar [aria-pressed=true],.juscite-calendar-tabs [aria-selected=true]{color:var(--ds-accent);border-color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px}.juscite-calendar-monthnav{display:flex;align-items:center;gap:12px;margin:8px 0 14px}.juscite-calendar-monthnav h2{font-size:18px;font-weight:550;margin:0 4px}.juscite-calendar-grid{border:1px solid var(--ds-border);border-radius:8px;overflow:hidden;background:var(--ds-surface-card)}.juscite-calendar-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}.juscite-calendar-week [role=columnheader]{text-align:center;font-size:12px;color:var(--ds-text-muted);padding:10px 0;background:var(--ds-surface-hover)}.juscite-calendar-day{font:inherit;min-width:0;min-height:90px;text-align:left;padding:9px 7px;background:var(--ds-surface-card);border:0;border-top:1px solid var(--ds-border-muted);border-right:1px solid var(--ds-border-muted);color:var(--ds-text);cursor:pointer;position:relative}.juscite-calendar-day:nth-child(7){border-right:0}.juscite-calendar-day:hover{background:var(--ds-surface-hover)}.juscite-calendar-day[aria-selected=true]{background:var(--ds-accent-soft);box-shadow:inset 0 0 0 2px var(--ds-accent)}.juscite-calendar-day[aria-current=date] .juscite-calendar-date{font-weight:700;color:var(--ds-accent)}.juscite-calendar-day.outside{color:var(--ds-text-muted);background:var(--ds-surface-hover)}.juscite-calendar-date{display:flex;align-items:center;justify-content:space-between;font-variant-numeric:tabular-nums}.juscite-calendar-day em{font-size:10px;font-style:normal;padding:1px 3px;border-radius:3px}.juscite-calendar-day .holiday{color:var(--ds-danger);background:var(--ds-surface-hover)}.juscite-calendar-day .makeup{color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-day small{font-size:10px;display:block;margin:5px 0;color:var(--ds-text-muted)}.juscite-calendar-badges{display:flex;flex-wrap:wrap;gap:3px}.juscite-calendar-badges i{font-style:normal;font-size:9px;white-space:nowrap;color:var(--ds-accent);background:var(--ds-accent-soft);padding:1px 3px;border-radius:3px}.juscite-calendar-daypanel{float:none;width:auto;padding:16px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);max-height:710px;overflow:auto}.juscite-calendar-daypanel h2{font-size:14px}.juscite-calendar-item{padding:12px 0;border-bottom:1px solid var(--ds-border-muted);font-size:12px;line-height:1.7;overflow-wrap:anywhere}.juscite-calendar-item:last-child{border:0}.juscite-calendar-item strong{font-weight:550}.juscite-calendar-item p{color:var(--ds-text-muted);margin:4px 0}.juscite-calendar-item button{font-size:11px;padding:4px 7px;min-height:28px}.juscite-calendar-bottom{align-items:start;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;margin-top:20px}.juscite-calendar-culture,.juscite-calendar-weekpanel{padding:18px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);font-size:12px;line-height:1.8}.juscite-calendar-bottom h2{font-size:16px;font-weight:550;margin:0 0 12px}.juscite-calendar-bottom h3{font-size:14px;font-weight:550}.juscite-calendar-weekpanel{max-height:650px;overflow:auto}.juscite-calendar-culture a{color:var(--ds-accent)}.juscite-calendar-search{display:flex;flex-direction:column;gap:8px;font-size:12px;max-width:500px;margin:18px 0}.juscite-calendar-tabs{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:14px}.juscite-calendar-sort{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:nowrap}.juscite-calendar-page table{min-width:1100px}.juscite-calendar-page td .juscite-schedule-actions{min-width:260px}
  .juscite-calendar-overlay{position:fixed;inset:0;background:#0005;z-index:60;display:flex;align-items:center;justify-content:center;padding:20px}.juscite-calendar-modal{width:800px;max-width:100%;max-height:calc(100vh - 40px);overflow:auto;padding:22px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:10px;box-shadow:0 18px 55px #0003}.juscite-calendar-modal.fullscreen{width:100%;height:100%;max-height:none}.juscite-calendar-modal>.juscite-schedule-heading{margin-bottom:18px}.juscite-calendar-modal h2{font-size:18px}.juscite-calendar-modal h3{font-size:15px}.juscite-calendar-modal .juscite-schedule-grid{max-width:none}.juscite-calendar-connection-row{display:flex;flex-wrap:wrap;gap:10px 20px;padding:7px 0;font-size:12px}.juscite-calendar-connection-row label{display:flex;align-items:center;gap:6px}.juscite-calendar-page .juscite-calendar-modal .inline{display:flex;flex-direction:row;align-items:center;gap:8px}.juscite-calendar-overlay [role=alertdialog]{border-top:1px solid var(--ds-border);margin-top:12px;padding-top:8px;font-size:12px}
  @media(max-width:1120px){.juscite-calendar-layout{grid-template-columns:minmax(0,1fr)}.juscite-calendar-daypanel{max-height:370px}.juscite-calendar-bottom{grid-template-columns:1fr}}@media(max-width:640px){.juscite-calendar-clock{font-size:18px}.juscite-calendar-day{padding:7px 3px;min-height:84px}.juscite-calendar-day small{font-size:9px}.juscite-calendar-badges i{font-size:8px;padding:0 1px}.juscite-calendar-monthnav{gap:8px}.juscite-calendar-monthnav h2{font-size:16px}.juscite-calendar-page table{min-width:0}.juscite-calendar-page td .juscite-schedule-actions{min-width:0}.juscite-calendar-overlay{padding:10px}.juscite-calendar-modal{padding:16px;max-height:calc(100vh - 20px)}.juscite-calendar-modal .juscite-schedule-heading{align-items:flex-start}}
`

export default {
  name: 'juscite-schedule-client',
  inject: ['slots'],
  apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); return () => style.remove() }, undefined, 'application')
    ctx.effect(() => {
      const admit = () => request('/scheduled-jobs/session/admit', {}).catch((error) => {
        if (error.status !== 401 && error.status !== 403) window.dispatchEvent(new CustomEvent('juscite-schedule-jobs-admit-error', { detail: String(error.message || error) }))
      })
      void admit()
      const onAdmitError = (event) => { if (event?.detail) console.warn('[juscite-schedule-links] 定时会话接通失败：', event.detail) }
      window.addEventListener('juscite:access-changed', admit)
      window.addEventListener('juscite-schedule-jobs-admit-error', onAdmitError)
      return () => { window.removeEventListener('juscite:access-changed', admit); window.removeEventListener('juscite-schedule-jobs-admit-error', onAdmitError) }
    }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-deadlines', id: 'butler-deadlines', scope: 'application', category: 'deadlines', order: 5, label: '期限管理' }, (props) => h(DeadlinesPage, { ...props, ScanPanel, Advanced, Evidence, TextToJobPanel }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'hearing-calendar', id: 'hearing-calendar', scope: 'application', category: 'deadlines', order: 0, label: '开庭日历' }, (props) => h(HearingCalendarPage, { ...props, ScanPanel, Advanced }))
  },
}
