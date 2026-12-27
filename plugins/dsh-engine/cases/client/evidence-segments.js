import React, { useState } from 'react'
import { moveItem, toggleItem } from './helpers/client-io.js'
import { uiBtn } from './helpers/client-ui.js'

const h = React.createElement
const button = (label, onClick, disabled = false) => uiBtn(h, label, onClick, disabled)
const textOf = row => row.pageRanges.map(([from, to]) => from === to ? String(from) : from + '–' + to).join('，')
const ref = s => ({ id: s.id, revision: s.revision })

function parsePages(text) {
  return text.split(/[,，、]/).map(value => {
    const pair = value.trim().match(/^(\d+)(?:\s*[-–至]\s*(\d+))?$/)
    if (!pair || Number(pair[1]) < 1 || Number(pair[1]) > Number(pair[2] ?? pair[1])) throw Error('页码格式示例：1-2，5')
    return [Number(pair[1]), Number(pair[2] ?? pair[1])]
  })
}

function buildSegmentSources(ordered, items) {
  return ordered.reduce((sources, s) => {
    const id = s.evidenceId
    if (sources.at(-1)?.id !== id) sources.push({ id, revision: items.find(r => r.id === id).revision, segments: [] })
    sources.at(-1).segments.push(ref(s))
    return sources
  }, [])
}

export function EvidenceSegments({ state, run, caseId }) {
  return h(Panel, { key: caseId, state, run })
}

function SegmentList({ rows, picked, pick, editing, edit, title, range, move, change, act, reset, confirm, failed, open }) {
  return h('ol', null, rows.map((s, i) => h('li', { key: s.id },
    h('label', null, h('input', { type: 'checkbox', checked: picked.includes(s.id), onChange: () => { confirm(false); failed(null); pick(toggleItem(picked, s.id)) } }),
      s.name + ' · 第 ' + textOf(s) + ' 页 / 共 ' + s.pageCount + ' 页 · 版本 ' + s.revision),
    button('上移', () => move(i, -1), i === 0), button('下移', () => move(i, 1), i === rows.length - 1),
    button('编辑片段', () => { edit(s); title(s.name); range(textOf(s)) }),
    button('移出片段', () => act(async () => {
      await change('delete', { id: s.id, expectedRevision: s.revision })
      if (editing?.id === s.id) reset()
      pick(picked.filter(id => id !== s.id))
    })),
    s.sources && h('details', null, h('summary', null, '派生来源'), s.sources.map(origin => h('p', { key: origin.segmentId },
      origin.name + ' · ' + origin.fid + ' · 页 ' + textOf(origin) + ' · 版本 ' + origin.segmentRevision + ' ',
      button('查旧片段', () => act(async () => { open((await change('history', { id: origin.segmentId, revision: origin.segmentRevision })).segment) }))))))))
}

function MergeSplitControls({ ordered, items, batches, current, batch, inBatch, mergeName, rename, signed, confirm, failed, picked, pick, publish }) {
  return h(React.Fragment, null,
    h('h4', null, '选定顺序'),
    h('p', null, '跨证据选择会保留，取消勾选再选可移到末尾。只替换所选目录中的条目，原件与历史片段保留。'),
    h('ol', null, ordered.map(s => h('li', { key: s.id }, items.find(r => r.id === s.evidenceId)?.name + ' / ' + s.name + ' · ' + textOf(s),
      button('取消选择', () => { confirm(false); failed(null); pick(picked.filter(id => id !== s.id)) })))),
    h('label', null, '替换目录 ', h('select', { value: current?.id || '', onChange: e => { confirm(false); failed(null); batch(e.target.value) } },
      batches.map(row => h('option', { key: row.id, value: row.id }, row.title || row.id)))),
    (!current || !inBatch) && h('p', null, '请先将所选原证据加入同一可编辑目录，且不要排除。'),
    h('label', null, '合并件名称 ', h('input', { value: mergeName, maxLength: 160, onChange: e => { failed(null); rename(e.target.value) } })),
    h('p', null, h('label', null, h('input', { type: 'checkbox', checked: signed, onChange: e => confirm(e.target.checked) }), '如含签名，我确认派生件不能沿用原签名效力')),
    button('拆分为多份证据', () => publish('split-confirm'), !inBatch || ordered.length < 2 || ordered.some(s => s.evidenceId !== ordered[0].evidenceId)),
    button('按顺序合并为一份证据', () => publish('merge'), !inBatch || ordered.length < 2 || !mergeName.trim()))
}

function Panel({ state, run }) {
  const [selected, choose] = useState(''), [batchId, batch] = useState('')
  const [name, title] = useState(''), [pages, range] = useState(''), [editing, edit] = useState(null)
  const [picked, pick] = useState([]), [mergeName, rename] = useState('')
  const [signed, confirm] = useState(false), [busy, lock] = useState(false), [task, pending] = useState(null)
  const [message, report] = useState(''), [retry, failed] = useState(null), [historic, open] = useState(null)
  const { items, batches, segments } = state
  const item = items.find(r => r.id === selected) ?? items[0]
  const rows = segments.filter(s => s.evidenceId === item?.id)
  const current = batches.find(b => b.id === batchId) ?? batches[0]
  const ordered = picked.map(id => segments.find(s => s.id === id)).filter(Boolean)
  const inBatch = ordered.every(s => current?.entries.some(e => e.evidenceId === s.evidenceId && !e.excluded))
  const reset = () => { title(''); range(''); edit(null) }
  const act = async fn => {
    if (busy) return
    lock(true); report(''); failed(null); open(null); confirm(false)
    try { await fn() } catch (e) { report(e.message) } finally { lock(false) }
  }
  const change = (action, body) => run('segments', { action, evidenceId: item.id, ...body })
  const move = (index, direction) => act(() => change('reorder', { segments: moveItem(rows.map(ref), index, index + direction) }))
  const publish = (op, last) => act(async () => {
    const body = last ?? { operationId: crypto.randomUUID(), batchId: current.id, expectedRevision: current.revision, sources: buildSegmentSources(ordered, items), name: mergeName, confirmSignature: signed }
    pending(body.operationId)
    try {
      const result = await run(op, body)
      report('已登记 ' + result.derived.map(row => row.name + '（' + row.pageCount + ' 页）').join('、') + '。选择新证据可查看来源。')
      reset(); pick([]); confirm(false); rename('')
    } catch (error) { failed({ op, body }); throw error } finally { pending(null) }
  })
  const cancel = async () => { try { await run('segments', { action: 'cancel', operationId: task }) } catch (error) { report(error.message) } }
  return h('details', { 'data-evidence-segments': '' }, h('summary', null, '证据片段与 PDF 拆并'),
    !items.length ? h('p', null, '请先登记 PDF 证据。') : h('fieldset', { disabled: busy },
      h('legend', null, '建立片段'),
      h('label', null, '原证据 ', h('select', { value: item.id, onChange: e => { choose(e.target.value); reset(); open(null) } },
        items.map(r => h('option', { key: r.id, value: r.id }, r.name + ' · ' + r.id.slice(-8))))),
      h('p', null, '按原件页码填写，从第 1 页起。多个页段用逗号分隔，按填写顺序取页。'),
      h('label', null, '片段名 ', h('input', { value: name, maxLength: 160, onChange: e => title(e.target.value) })),
      h('label', null, '原件页段 ', h('input', { placeholder: '1-2，5', value: pages, onChange: e => range(e.target.value) })),
      button(editing ? '更新片段' : '添加片段', () => act(async () => { await change(editing ? 'update' : 'create', { id: editing?.id, expectedRevision: editing?.revision ?? item.revision, name, pageRanges: parsePages(pages) }); reset() }), !name.trim() || !pages.trim()),
      editing && button('放弃编辑', reset),
      h(SegmentList, { rows, picked, pick, editing, edit, title, range, move, change, act, reset, confirm, failed, open }),
      historic && h('p', null, '原片段 ' + historic.name + ' · 第 ' + textOf(historic) + ' 页 · 原件版本 ' + historic.sourceRevision),
      h(MergeSplitControls, { ordered, items, batches, current, batch, inBatch, mergeName, rename, signed, confirm, failed, picked, pick, publish })),
    task && h('p', { role: 'status' }, '正在处理所选页段… ', button('取消切并', cancel)),
    message && h('p', { role: 'status' }, message),
    retry && button('按上次选择重试', () => publish(retry.op, retry.body), busy))
}
