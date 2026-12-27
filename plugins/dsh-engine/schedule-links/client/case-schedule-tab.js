/* P07-W52（A0432）：办案日程子面（六类筛选、待确认、等待来源、文本解析候选）。 */
import React from 'react'
import { button, h, request } from './client-shared.js'

const { useState, useEffect, useRef } = React
const caseScheduleKinds = { motion: '动议', evidence: '证据', deadline: '期限跟踪', external: '等待外部', meeting: '会访', other: '其他办案事项' }
const caseScheduleDueLabels = { due_at: '到期', waiting_on: '等谁', waiting_since: '从何日起等' }

function dueCell(row) {
  if (row.meta.due_type === 'waiting_on') return `等 ${row.meta.waiting_on || '—'}${row.meta.waiting_since ? `（自 ${row.meta.waiting_since} 起）` : ''}`
  if (row.meta.due_type === 'waiting_since') return `自 ${row.meta.waiting_since || '—'} 起等`
  return row.due_at || '未定日'
}

function CaseScheduleTable({ label, list, nameOfCase, actions }) {
  return h('section', { 'aria-label': label },
    h('h2', null, `${label}（${list.length}）`),
    list.length === 0 ? h('p', { className: 'muted' }, '当前筛选下暂无记录。') : h('div', { className: 'juscite-schedule-table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, ['事项', '六类', '八类', '到期 / 等待', '来源依据', '来源材料', '关联案件', '操作'].map((t) => h('th', { key: t }, t)))),
      h('tbody', null, list.map((row) => h('tr', { key: row.id, 'data-case-schedule-id': row.id },
        h('td', { 'data-label': '事项' }, h('strong', null, row.title), row.note ? h('small', null, row.note) : null),
        h('td', { 'data-label': '六类' }, caseScheduleKinds[row.meta.kind] || row.meta.kind || '—', h('small', null, caseScheduleDueLabels[row.meta.due_type] || row.meta.due_type || '')),
        h('td', { 'data-label': '八类' }, row.category || '其他'),
        h('td', { 'data-label': '到期 / 等待' }, dueCell(row)),
        h('td', { 'data-label': '来源依据' }, row.meta.source_ref || '—'),
        h('td', { 'data-label': '来源材料' }, row.origin ? `${row.origin.materialId || '—'}${row.origin.revision !== undefined && row.origin.revision !== null ? ' · rev ' + row.origin.revision : ''}` : '—'),
        h('td', { 'data-label': '关联案件' }, nameOfCase(row.case_id)),
        h('td', { 'data-label': '操作' }, actions(row))))))))
}

function ReminderEditor({ form, categories, busy, setForm, onSave }) {
  return h('form', { className: 'juscite-schedule-editor', 'aria-label': '编辑办案日程提醒', onSubmit: onSave, onKeyDown: (e) => { if (e.key === 'Escape' && !busy) setForm(null) } },
    h('h2', null, '提醒详情 / 编辑'),
    h('div', { className: 'juscite-schedule-grid' },
      h('label', null, '标题', h('input', { required: true, value: form.title, onChange: (e) => setForm((c) => ({ ...c, title: e.target.value })) })),
      h('label', null, '八类', h('select', { 'aria-label': '八类', value: form.category || '其他', onChange: (e) => setForm((c) => ({ ...c, category: e.target.value })) }, (categories.length ? categories : ['其他']).map((v) => h('option', { key: v, value: v }, v)))),
      h('label', null, '到期时间', h('input', { value: form.due_at || '', onChange: (e) => setForm((c) => ({ ...c, due_at: e.target.value })), placeholder: 'YYYY-MM-DD HH:mm；留空=未定日' })),
      h('label', { className: 'wide' }, '备注（法定依据原文等）', h('textarea', { rows: 2, value: form.note || '', onChange: (e) => setForm((c) => ({ ...c, note: e.target.value })) }))),
    h('p', { className: 'muted' }, `记录版本 ${form.revision}${form.origin ? ` · 来源材料 ${form.origin.materialId || '—'}${form.origin.revision !== undefined && form.origin.revision !== null ? ' rev ' + form.origin.revision : ''}` : ''}；手录非日期与未知类型不会被伪报为法定期限。`),
    h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '保存中…' : '保存修改'), button('取消编辑', () => setForm(null), { disabled: busy })))
}

function ReminderParsePanel({ parseText, setParseText, parsed, busy, onParse, onConfirm }) {
  return h('section', { 'aria-label': '文本解析建提醒（候选确认后才入日程）' },
    h('h2', null, '从文本解析提醒候选'),
    h('p', { className: 'muted' }, '粘贴含绝对日期与时间的材料文本；候选先预览，逐条确认才落正式日程；未指定时间的候选标注「未指定时间（可全天）」，不自动补 9 点。'),
    h('form', { onSubmit: (e) => { e.preventDefault(); void onParse() } },
      h('textarea', { required: true, rows: 3, value: parseText, onChange: (e) => setParseText(e.target.value), 'aria-label': '待解析文本', placeholder: '例：2026年12月15日上午9点开庭；同日下午15点会见当事人。', style: { width: '100%', maxWidth: 880 } }),
      h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || !parseText.trim() }, busy ? '解析中…' : '解析候选'))),
    parsed?.unparsed?.length > 0 && h('p', { role: 'note' }, '以下日期片段无法构成真实日历日期，未入候选：' + parsed.unparsed.map((r) => r.text).join('、')),
    parsed?.candidates?.length ? h('ul', null, parsed.candidates.map((c, i) => h('li', { key: i },
      h('strong', null, c.title), h('span', null, ` · ${c.date}${c.time ? ' ' + c.time : ' · 未指定时间（可全天）'}`),
      c.confirmedEventId ? h('span', { className: 'muted' }, ' · 已入日程') : button('确认入日程', () => { void onConfirm(c) }, { disabled: busy })))) : null)
}

export function CaseScheduleTab({ caseId, setCaseId, cases, nameOfCase, onNavigateApplication }) {
  const [rows, setRows] = useState(null), [kind, setKind] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null), [categories, setCategories] = useState([]), [parseText, setParseText] = useState(''), [parsed, setParsed] = useState(null)
  const serial = useRef(0)
  const load = async () => {
    const seq = ++serial.current; setLoading(true)
    try { const v = await request('/reminders?' + new URLSearchParams({ includeDone: '1', includeProposed: '1', ...(caseId ? { caseId } : {}), limit: '500' })); if (seq === serial.current) { setRows(v.reminders || []); setError('') } }
    catch (f) { if (seq === serial.current) { setRows(null); setError(f.message) } } finally { if (seq === serial.current) setLoading(false) }
  }
  useEffect(() => { void load(); return () => { serial.current++ } }, [caseId])
  useEffect(() => { let live = true; request('/reminders/categories').then((v) => { if (live) setCategories(Array.isArray(v.categories) ? v.categories : []) }, () => { if (live) setCategories([]) }); return () => { live = false } }, [])
  const run = async (work, msg) => {
    setBusy(true); setError(''); setNotice('')
    try { await work(); if (msg) setNotice(msg); await load() }
    catch (f) { setError(f.status === 409 ? '该记录已被其他窗口修改（版本已变更），已重新读取，请核对后重试。' : f.message) } finally { setBusy(false) }
  }
  const filtered = (rows || []).filter((r) => kind === '' || r.meta.kind === kind)
  const pending = filtered.filter((r) => r.meta.state === 'proposed' && !r.done), effective = filtered.filter((r) => r.meta.state !== 'proposed' && !r.done), waiting = filtered.filter((r) => r.origin && r.meta.state !== 'confirmed' && !r.done)
  const rowActions = (row) => h('div', { className: 'juscite-schedule-actions' },
    row.meta.state === 'proposed' ? button('确认生效', () => run(() => request('/reminders/confirm', { id: row.id, expectedRevision: row.revision }), '已确认生效；要成为真实法律期限/庭期请到「期限管理」或「开庭日历」登记。'), { disabled: busy })
      : row.done ? button('撤销完成', () => run(() => request('/reminders/undo', { id: row.id }), '已撤销完成；记录恢复为未完成。'), { disabled: busy })
        : button('完成', () => run(() => request('/reminders/done', { id: row.id }), '已标为完成。'), { disabled: busy }),
    row.meta.state === 'proposed' && button('驳回', () => run(() => request('/reminders/delete', { id: row.id }), '已驳回该候选；不进正式列表，来源材料保留不变。'), { disabled: busy }),
    button('详情 / 编辑', () => { void run(async () => { setForm((await request('/reminders/item?id=' + encodeURIComponent(row.id))).reminder) }, '') }, { disabled: busy }),
    row.meta.source_ref && button('查来源', () => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: row.case_id, sourceRef: row.meta.source_ref || undefined }) === false) setError('来源页面暂不可用；来源依据仍完整保留在本条记录里。') }, { disabled: busy }),
    row.case_id && button('定位案件', () => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: row.case_id }) === false) setError('案件入口暂不可用；记录保留不变。') }, { disabled: busy }))
  return h('section', { className: 'juscite-schedule-page', 'aria-label': '办案日程' },
    h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '办案日程'), h('p', { className: 'muted' }, rows ? `待确认 ${pending.length} 条 · 等待来源确认 ${waiting.length} 条 · 已生效 ${effective.length} 条 · 已完成 ${filtered.filter((r) => r.done).length} 条；拟办不进真实期限/庭期统计` : loading ? '正在读取办案日程…' : '办案日程暂不可用')),
      h('div', { className: 'juscite-schedule-actions' }, button('刷新', () => { void load() }, { disabled: loading || busy }))),
    error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
    form && h(ReminderEditor, { form, categories, busy, setForm, onSave: (e) => { e.preventDefault(); void run(async () => { await request('/reminders/update', { id: form.id, expectedRevision: form.revision, title: form.title, due_at: form.due_at, note: form.note, category: form.category }); setForm(null) }, '已保存；改到期时间后按新时点提醒，手录日期不会被当作法定期限。') } }),
    h(ReminderParsePanel, {
      parseText, setParseText, parsed, busy,
      onParse: () => run(async () => { const v = await request('/reminders/parse', { text: parseText }); setParsed(v); if (!v.candidates?.length && !v.unparsed?.length) setNotice('未从文本解析出候选；只认绝对日期（YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年MM月DD日），相对日期不猜。') }, ''),
      onConfirm: (c) => run(async () => { if (c.confirmedEventId) { setNotice('该候选已入日程，不重复创建。'); return }; await request('/events', { title: c.title, start: c.date + 'T' + (c.time ?? '00:00') + ':00+08:00' }); setParsed(await request('/reminders/parse', { text: parseText })) }, '已确认入日程；重跑相同 span 不会再出现确认入口。'),
    }),
    h('div', { className: 'juscite-schedule-filters' },
      h('label', null, '六类筛选', h('select', { 'aria-label': '六类筛选', value: kind, onChange: (e) => setKind(e.target.value) }, h('option', { value: '' }, '全部六类'), Object.entries(caseScheduleKinds).map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: (e) => setCaseId(e.target.value) }, h('option', { value: '' }, '全部案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title))))),
    loading && !rows ? h('p', { className: 'juscite-schedule-empty', role: 'status' }, '正在读取办案日程…') : h(React.Fragment, null,
      h(CaseScheduleTable, { label: '待确认（来源提取候选）', list: pending, nameOfCase, actions: rowActions }),
      h(CaseScheduleTable, { label: '等待来源确认（有来源材料、尚未确认生效）', list: waiting, nameOfCase, actions: rowActions }),
      h(CaseScheduleTable, { label: '已生效记录', list: effective, nameOfCase, actions: rowActions })))
}
