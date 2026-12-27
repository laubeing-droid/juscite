import React, { useState, useEffect, useRef } from 'react'
import { downloadBase64, moveItem } from './helpers/client-io.js'
import { ROW } from './helpers/client-ui.js'

const h = React.createElement
const sectionStyle = { ...ROW, margin: '10px 0' }
const FAILURE_REASON = { PASSWORD_REQUIRED: '密码不正确或未提供', PDF_SIGNATURE_CONFIRM_REQUIRED: '签名文档需要确认', volume_interrupted: '处理意外中断，请重试', evidence_changed: '原件已更新，请替换明细' }
const TASK_STATUS = { processing: '处理中', pending: '排队中', failed: '未生成', cancelled: '已取消', completed: '已完成', stale: '旧版产物' }

function useEvidenceListState({ caseId, api }) {
  const [rows, setRows] = useState([]), [materials, setMaterials] = useState([]), [index, select] = useState(0)
  const [material, choose] = useState(''), [note, writeNote] = useState(''), [purpose, writePurpose] = useState('')
  const [task, track] = useState(null), [error, report] = useState(''), [busy, lock] = useState(false)
  const [confirmSignature, confirm] = useState(false), password = useRef(null), [order, sort] = useState([])
  const row = rows[index], items = row?.items || [], selected = materials.find(m => m.id === material)
  const active = task && ['processing', 'pending'].includes(task.status)
  const act = async fn => { lock(true); report(''); try { await fn() } catch (e) { report(e.message) } finally { lock(false) } }
  const lists = (action, fields) => api('/evidence-lists', { caseId, action, ...fields })
  const load = async () => { const data = await lists('read'); setRows(data.lists); setMaterials(data.materials) }
  const query = (id, download = false) => api('/volumes/supplement?' + new URLSearchParams({ caseId, jobId: id, download: download ? '1' : '0' }))
  useEffect(() => {
    sort(items.map(i => i.id)); track(row?.latest || null); confirm(false)
    if (password.current) password.current.value = ''
  }, [row])
  useEffect(() => {
    if (!active) return
    let live = true
    const timer = setTimeout(async () => {
      try { const result = await query(task.id); if (live) track(result.task) }
      catch (e) { if (live) { report(e.message); track(null) } }
    }, 500)
    return () => { live = false; clearTimeout(timer) }
  }, [task])
  const secrets = () => { const v = password.current.value; password.current.value = ''; return v ? [v] : [] }
  const target = () => ({ listId: row?.id, revision: row?.revision })
  const change = (action, fields = {}) => act(async () => {
    const source = action === 'add' || action === 'replace' ? { materialId: selected.id, sourceRevision: selected.revision, passwords: secrets() } : {}
    const result = await lists(action, { ...target(), ...source, ...fields })
    if (action === 'create') select(result.lists.length - 1)
    if (action === 'add') { writePurpose(''); writeNote('') }
    await load()
  })
  const run = action => act(async () => {
    const { task: t } = await api('/volumes/supplement', { caseId, ...target(), action, ids: order, confirmSignature, passwords: secrets() })
    confirm(false); track(t)
  })
  const download = () => act(async () => {
    const result = await query(task.id, true)
    track(result.task)
    downloadBase64(result.content, (result.task.stale ? '历史快照-' : '') + '证据卷-' + task.id + '.pdf', 'application/pdf')
  })
  const move = (i, n) => sort(moveItem(order, i, i + n))
  return { rows, materials, index, select, material, choose, note, writeNote, purpose, writePurpose, task, track, error, busy, confirmSignature, confirm, password, order, row, items, selected, active, act, load, query, change, run, download, move }
}

function EvidenceItemRow({ item, i, total, from, endPage, busy, selected, move, change, button }) {
  return h('div', { style: { ...sectionStyle, borderBottom: '1px solid var(--ds-border)', paddingBottom: 8 } },
    h('div', { style: { flex: '1 1 210px', overflowWrap: 'anywhere' } },
      h('strong', null, item.bates_start + '. ' + item.title),
      h('div', null, '编页 ' + item.page_start + '–' + item.page_end + ' · 目录预估 ' + from + '–' + endPage),
      h('div', null, [item.purpose, item.note].filter(Boolean).join(' · '))),
    button('上移', () => move(i, -1), !i || busy), button('下移', () => move(i, 1), i === total - 1 || busy),
    button('替换为所选原件', () => change('replace', { itemId: item.id }), busy || !selected),
    button('移出清单', () => change('remove', { itemId: item.id }), busy))
}

function VolumeTaskStatus({ task, active, busy, query, track, act, download, button }) {
  const failure = task.failure
  return h('div', { role: 'status' },
    task.stale && h('strong', null, '历史快照 · '),
    TASK_STATUS[task.status],
    active && h('progress', { value: task.progress, max: 100 }),
    !active && task.previousId && button('查看上次成功件', () => act(async () => track((await query(task.previousId)).task)), busy),
    failure && h('p', null, (task.items.find(i => i.id === failure.itemId)?.title || '合卷') + ' · ' + (FAILURE_REASON[failure.code] || failure.code)),
    task.result && h('div', null,
      ...task.result.entries.map((r, i) => h('div', { key: i }, r.title + ' · ' + r.start + '–' + r.end)),
      button(task.stale ? '下载历史快照' : '下载合卷 PDF', download, busy)))
}

export function EvidencePanel({ caseId, api, button, control }) {
  const s = useEvidenceListState({ caseId, api })
  const field = (name, value, fn) => h('input', { style: control, placeholder: name, 'aria-label': name, value, onChange: e => fn(e.target.value) })
  let start = 2
  return h('details', { style: { margin: '12px 0' }, onToggle: e => { if (e.currentTarget.open) s.act(s.load) } },
    h('summary', null, '证据工作台 · 清单与补充卷'),
    h('div', { style: sectionStyle },
      ...s.rows.map((r, i) => button('清单' + r.kind + ' · ' + r.items.length + '件', () => s.select(i), s.busy || i === s.index, { key: r.id })),
      button('新建清单', () => s.change('create', { previousListId: s.rows.at(-1)?.id ?? null }), s.busy || s.rows.length >= 6),
      button('刷新材料', () => s.act(s.load), s.busy)),
    s.error && h('p', { role: 'alert' }, s.error),
    s.row && h('section', null,
      h('strong', null, '证据清单' + s.row.kind + ' · 版本 ' + s.row.revision),
      h('div', { style: sectionStyle },
        h('select', { style: { ...control, maxWidth: '100%' }, 'aria-label': '本案原件', value: s.material, onChange: e => s.choose(e.target.value) },
          h('option', { value: '' }, '选择已登记的原件'), ...s.materials.map(m => h('option', { value: m.id, key: m.id }, m.name))),
        field('证明目的', s.purpose, s.writePurpose), field('备注', s.note, s.writeNote),
        button('加入明细', () => s.change('add', { note: s.note, purpose: s.purpose }), s.busy || !s.selected)),
      h('div', { style: sectionStyle },
        h('input', { ref: s.password, type: 'password', autoComplete: 'off', style: control, placeholder: '本次密码（如需）', 'aria-label': '本次密码' }),
        h('label', null, h('input', { type: 'checkbox', checked: s.confirmSignature, onChange: e => s.confirm(e.target.checked) }), '已知合卷无法证明原签名有效')),
      h('p', null, '上下移动调整出卷顺序。保存顺序后，清单与后续清单会连续重编号。'),
      s.order.map((id, i) => {
        const item = s.items.find(t => t.id === id)
        if (!item) return null
        const from = start; start += item.pages
        return h(EvidenceItemRow, { key: id, item, i, total: s.order.length, from, endPage: start - 1, busy: s.busy, selected: s.selected, move: s.move, change: s.change, button })
      }),
      h('small', null, '目录按一页预估，实际页码以生成后的目录和书签为准。'),
      h('div', { style: sectionStyle },
        button('保存清单顺序', () => s.change('reorder', { ids: s.order }), s.busy || !s.order.some((id, i) => s.items[i]?.id !== id)),
        button('合并本清单', () => s.run('merge'), s.busy || !!s.active || !s.items.length),
        button('生成带目录补充卷', () => s.run('supplement'), s.busy || !!s.active || !s.items.length),
        s.active && button('取消合卷', () => s.act(() => api('/volumes/supplement', { action: 'cancel', caseId, jobId: s.task.id })), s.busy)),
      s.task && h(VolumeTaskStatus, { task: s.task, active: s.active, busy: s.busy, query: s.query, track: s.track, act: s.act, download: s.download, button })))
}
