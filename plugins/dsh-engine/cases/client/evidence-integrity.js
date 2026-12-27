import React from 'react'
import { PageVisionPanel } from './page-vision.js'
import { ROW, uiBtn } from './helpers/client-ui.js'

const { useState, useEffect, useRef, createElement: h } = React
const button = (label, onClick, disabled = false) => uiBtn(h, label, onClick, disabled)
const field = (label, value, set, props = {}) => h('label', null, label, h('input', { value, onChange: e => set(e.target.value), ...props }))
const options = (values, value, set) => h('select', { value, onChange: e => set(e.target.value) }, values.map(k => h('option', { value: k, key: k }, k)))
const row = (...nodes) => h('div', { style: ROW }, ...nodes)
const notice = { borderLeft: '3px solid currentColor', paddingLeft: 9 }
const states = { confirmed: '已核定', pending: '待审核', rejected: '已退回', needs_more: '需补充' }

function Artifacts({ lineage, facts, save }) {
  const [parent, select] = useState(''), [kind, setKind] = useState('识别稿'), [body, write] = useState('')
  const [reason, explain] = useState(''), [targetType, setType] = useState('fact'), [targetId, setId] = useState(''), [revision, version] = useState('')
  const upstream = lineage.find(r => r.id === parent), target = facts.find(r => r.id === targetId)
  const add = async () => {
    if (await save('artifacts', { action: parent ? 'derive' : 'create', parents: parent ? [{ id: parent, revision: upstream.revision }] : [], kind, body })) write('')
  }
  return h('section', null, h('h4', null, '工件谱系'),
    row(field('工件类型', kind, setKind), h('label', null, '上游', h('select', { value: parent, onChange: e => select(e.target.value) },
      h('option', { value: '' }, '本件原件'), lineage.map(a => h('option', { key: a.id, value: a.id, disabled: !a.accepted }, a.kind + ' · ' + a.id.slice(0, 8)))))),
    h('textarea', { 'aria-label': '派生正文', rows: 3, value: body, onChange: e => write(e.target.value) }),
    button('登记待审工件', add, !body.trim() || !kind.trim() || !!parent && !upstream?.accepted),
    row(field('审核理由', reason, explain)),
    row(h('label', null, '关联目标', h('select', { value: targetType, onChange: e => { setType(e.target.value); setId(''); version('') } },
      h('option', { value: 'fact' }, '待证事实'), h('option', { value: 'document_section' }, '文书段落'), h('option', { value: 'legal_source' }, '已取得的法源'))),
      targetType === 'fact' ? h('select', { value: targetId, onChange: e => setId(e.target.value) }, h('option', { value: '' }, '请选择事实'), facts.map(f => h('option', { key: f.id, value: f.id }, f.title)))
        : row(field(targetType === 'document_section' ? '文书 ID#段号' : '法源原件 ID', targetId, setId), field('版本', revision, version))),
    lineage.map(a => {
      const commit = action => save('artifacts', { action, artifactId: a.id, expectedRevision: a.revision, reason, targetType, targetId,
        targetRevision: targetType === 'fact' ? target?.revision : targetType === 'document_section' ? Number(revision) : revision })
      return h('article', { key: a.id, style: { ...notice, margin: '12px 0', overflowWrap: 'anywhere' } },
        h('strong', null, a.kind + ' · ' + a.id.slice(0, 8) + ' · ' + (a.stale ? '已失效 · ' + a.stale : states[a.status])),
        h('div', null, '上游 ' + (a.parents.map(p => p.slice(0, 8)).join('、') || '原件')),
        h('pre', { style: { whiteSpace: 'pre-wrap' } }, a.body),
        h('details', null, h('summary', null, '核验记录与 SHA-256'), h('div', null, '原件 ' + a.source_sha256),
          h('div', null, '正文 ' + a.body_sha256), a.reviews.map(r => h('p', { key: r.revision }, r.operator + ' · ' + states[r.status] + ' · ' + r.reason))),
        row(...[['confirm', '核定'], ['reject', '退回'], ['needs_more', '需补充']].map(([action, label]) => button(label, () => commit(action), !!a.stale || !reason.trim())),
          button('引用到选定目标', () => commit('link'), !a.accepted || !targetId)),
        a.links.map(l => h('p', { key: JSON.stringify(l) }, (l.active ? '已关联' : '关联失效') + ' · ' + l.target_id + ' · 版本 ' + l.target_revision)))
    }))
}

function ImageCanvas({ image, page, marks, geometry, rect, angle, rotate, scale, zoom }) {
  const origin = useRef()
  if (!image) return null
  const highlight = (g, key) => h('span', { key, style: { position: 'absolute', pointerEvents: 'none', left: g[0] * 100 + '%', top: g[1] * 100 + '%',
    width: (g[2] - g[0]) * 100 + '%', height: (g[3] - g[1]) * 100 + '%', background: 'rgba(255,200,0,.35)', outline: '1px solid #9e6b00' } })
  const point = e => {
    const box = e.currentTarget.getBoundingClientRect()
    let x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), y = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height))
    for (let i = 0; i < angle; i += 90) [x, y] = [y, 1 - x]
    return [x, y]
  }
  return h('div', null,
    row(button('旋转 90°', () => rotate((angle + 90) % 360)), button('缩小', () => zoom(Math.max(0.5, scale - .25))), button('放大', () => zoom(Math.min(3, scale + .25))), button('取消框选', () => rect(null))),
    h('div', { style: { overflow: 'auto', maxHeight: 540 } }, h('div', { style: { display: 'grid', placeItems: 'center', width: scale * 100 + '%', aspectRatio: '1 / 1' } },
      h('div', {
        style: { position: 'relative', transform: 'rotate(' + angle + 'deg)', cursor: 'crosshair', touchAction: 'none', maxWidth: '100%' },
        onPointerDown: e => { origin.current = point(e); e.currentTarget.setPointerCapture(e.pointerId) },
        onPointerCancel: () => { origin.current = null },
        onPointerUp: e => {
          if (!origin.current) return
          const [x, y] = origin.current, [u, v] = point(e); origin.current = null
          if (u !== x && v !== y) rect([Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)])
        },
      },
        h('img', { alt: '批注原件第 ' + page + ' 页', src: 'data:image/png;base64,' + image, draggable: false, style: { display: 'block', width: '100%', userSelect: 'none' } }),
        marks.filter(a => !a.stale && a.geometry).map(a => highlight(a.geometry, a.id)), geometry && highlight(geometry, 'draft')))))
}

function PageTextEditor({ pageText, current, draft, change, reason, why, pick, save, data, page }) {
  return h('div', null, h('label', null, '当前页文字 · 选择引文', h('textarea', {
    ref: pageText, readOnly: true, value: current.text, style: { width: '100%' }, rows: 6,
    onSelect: e => {
      const { selectionStart: a, selectionEnd: b, value } = e.target
      pick(a === b ? null : { start: Array.from(value.slice(0, a)).length, end: Array.from(value.slice(0, b)).length, quote: value.slice(a, b) })
    },
  })),
    h('label', null, '逐页纠错稿', h('textarea', { rows: 6, style: { width: '100%' }, value: draft, onChange: e => change(e.target.value) })),
    row(field('纠错理由', reason, why), button('保存本页纠错', () => save('page-text', { page, text: draft, reason, expectedRevision: current.revision }), !reason.trim() || draft === current.text || data.sourceChanged)),
    h('details', null, h('summary', null, '识别原文与纠错历史'), data.history.length ? data.history.map(r => h('p', { key: r.revision }, r.reason + ' · ' + r.operator, h('br'), r.text)) : current.text))
}

function AnnotationsSection({ data, marks, page, current, type, choose, content, note, editing, edit, selection, pick, geometry, rect, submit, begin, focusQuote, mark, save, request, onPage, history, showHistory, tell }) {
  return h(React.Fragment, null,
    row(options(['备注', '疑点', '质证意见', '补证建议', '重点', '其他'], type, choose), field('标注内容', content, note),
      button(editing ? '更新标注' : '添加标注', submit, !content.trim() || data.sourceChanged || (editing?.stale && !selection && !geometry)),
      editing && button('取消编辑', () => { edit(null); note(''); rect(null); pick(null) })),
    h('p', null, selection?.quote ? '已选「' + selection.quote + '」' : '未选文字，可添加整页备注', geometry ? ' · 已选区域' : ''),
    row(button('标注历史', async () => { try { showHistory((await request('annotations', { history: 1 })).annotations) } catch (e) { tell(e.message) } }),
      ...data.annotations.filter(a => a.physical_page !== page).map(a => button('第 ' + a.physical_page + ' 页 · ' + (a.quote || a.content).slice(0, 20), () => onPage(a.physical_page)))),
    history && h('details', { open: true }, h('summary', null, '历次标注'), history.filter(a => a.physical_page === page).map(a => h('p', { key: a.id + a.revision },
      '版本 ' + a.revision + ' · ' + (a.deleted ? '已删除' : a.status + ' · ' + a.content + ' · ' + (a.quote || '整页'))))),
    marks.map(a => h('article', { key: a.id, style: notice }, h('p', null, a.type + ' · ' + (a.stale || a.status) + ' · ' + a.content),
      a.quote && button('查看引用「' + a.quote + '」', () => focusQuote(a)), row(button(a.stale ? '重新定位' : '修改标注', () => begin(a)), button(a.status === '待处理' ? '标为已处理' : '退回待处理',
        () => save('annotations', { action: 'update', id: a.id, expectedRevision: a.revision, sourceRevision: current.revision, page, status: a.status === '待处理' ? '已处理' : '待处理' }), !!a.stale),
        button('删除标注', () => mark('delete', a))))))
}

export function IntegrityPanel({ caseId, evidenceId, page, api, image, onPage, onChange, facts }) {
  const [data, load] = useState(null), [message, tell] = useState(''), [content, note] = useState(''), [type, choose] = useState('备注')
  const [draft, change] = useState(''), [reason, why] = useState(''), [selection, pick] = useState(null), [geometry, rect] = useState(null)
  const [angle, rotate] = useState(0), [scale, zoom] = useState(1), [editing, edit] = useState(null), [history, showHistory] = useState(null)
  const seq = useRef(0), pageText = useRef()
  const request = (path, query) => api('/evidence/' + path + '?' + new URLSearchParams({ caseId, evidenceId, page, ...query }))
  async function refresh() {
    const id = ++seq.current
    const [result, marks, artifacts] = await Promise.all([request('page-text'), request('annotations'), request('lineage')])
    if (id === seq.current) { load({ ...result, ...marks, ...artifacts }); change(result.current.text) }
  }
  useEffect(() => { refresh().catch(e => tell(e.message)); return () => { seq.current++ } }, [])
  async function save(path, body) {
    tell('')
    try {
      const result = await api('/evidence/' + path, { caseId, evidenceId, ...body })
      await refresh()
      if (path === 'page-text') await onChange()
      if (path === 'annotations') { edit(null); pick(null); note(''); rect(null) }
      showHistory(null); tell(result.affected?.length ? '纠错已保存，' + result.affected.length + ' 条引用待复核' : '已更新')
      return result
    } catch (e) { tell(e.message) }
  }
  function focusQuote(m) {
    const source = pageText.current
    if (!source) return
    source.focus(); const chars = Array.from(source.value)
    if (m.start != null && !m.stale) source.setSelectionRange(chars.slice(0, m.start).join('').length, chars.slice(0, m.end).join('').length)
    else tell(m.stale || '请选择当前页文字重新核对')
    source.scrollIntoView({ block: 'nearest' })
  }
  const marks = (data?.annotations ?? []).filter(a => a.physical_page === page), current = data?.current
  const scan = h(PageVisionPanel, { caseId, evidenceId, api, onPage }), alert = message && h('p', { role: 'status' }, message)
  if (!data) return h('section', null, alert, scan, button('重读本页', () => refresh().catch(e => tell(e.message))))
  const mark = (action, a) => save('annotations', { id: a?.id, expectedRevision: a?.revision, action, sourceRevision: current.revision, page })
  const begin = a => { edit(a); choose(a.type); note(a.content); rect(a.geometry ?? null); pick(a.stale ? null : { start: a.start, end: a.end, quote: a.quote }) }
  const submit = () => save('annotations', { type, content, action: editing ? 'update' : 'create', id: editing?.id, expectedRevision: editing?.revision,
    reanchor: !!editing?.stale, sourceRevision: current.revision, start: selection?.start ?? null, end: selection?.end ?? null, quote: selection?.quote ?? '', page, geometry })
  return h('section', { 'aria-label': '逐页复核与标注' }, alert, scan, h('h3', null, '第 ' + page + ' 页 · 校对与批注'),
    data.sourceChanged && h('p', { role: 'alert' }, '原件内容已变，请重新登记原件'),
    !data.indexed && row('检索索引待恢复', button('重建索引', () => save('page-text', { action: 'reindex' }))),
    h('div', { style: { display: 'grid', gridTemplateColumns: image ? 'repeat(auto-fit,minmax(min(320px,100%),1fr))' : '1fr', gap: 12 } },
      h(ImageCanvas, { image, page, marks, geometry, rect, angle, rotate, scale, zoom }),
      h(PageTextEditor, { pageText, current, draft, change, reason, why, pick, save, data, page })),
    h(AnnotationsSection, { data, marks, page, current, type, choose, content, note, editing, edit, selection, pick, geometry, rect, submit, begin, focusQuote, mark, save, request, onPage, history, showHistory, tell }),
    h(Artifacts, { lineage: data.artifacts, facts, save }))
}
