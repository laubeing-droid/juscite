import React from 'react'
import { DOCX_MIME, downloadBase64, toggleItem } from './helpers/client-io.js'

const { createElement: h, useState, useRef, useLayoutEffect } = React
const row = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }
const literal = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }

export function MaterialExcerpts(props) {
  return h(Panel, { ...props, key: JSON.stringify([props.caseId, props.files.map(f => [f.fid, f.sha256, f.updatedAt])]) })
}

async function runExcerptAction({ action, request, keys, pairs, pair, explanation, question, alive, set, pick, tell, lock }) {
  lock(true); tell('')
  try {
    if (action === 'export') {
      const pairRevisions = pairs.filter(p => keys.includes(p.a) && keys.includes(p.b)).map(p => [keys.indexOf(p.a) + 1, keys.indexOf(p.b) + 1, p.revision])
      const result = await request(action, { keys, pairRevisions })
      if (!alive.current) return
      downloadBase64(result.base64, result.filename, DOCX_MIME)
      tell('已生成 ' + result.count + ' 条摘录，请核对下载文件。')
      return
    }
    if (action === 'compare') await request(action, { keys, expectedRevision: pair?.revision ?? 0, explanation, question })
    if (!alive.current) return
    const next = await request('list')
    if (!alive.current) return
    set(next)
    pick(action === 'compare' ? keys.filter(k => next.rows.some(r => r.key === k)) : [], next.pairs)
    if (action === 'compare') tell('对照已记录。')
  } catch (e) {
    if (alive.current) { set(null); pick([]); tell(e.message || '无法读取摘录，请重新核对权限和版本') }
  } finally { if (alive.current) lock(false) }
}

function ExcerptCard({ r, i, keys, busy, pairs, position, refs, pick, tell, onPage, button }) {
  return h('article', {
    key: r.key, tabIndex: -1, ref: el => { if (el) refs.current.set(r.key, el); else refs.current.delete(r.key) },
    style: { borderBottom: '1px solid currentColor', padding: '12px 0', overflowWrap: 'anywhere' },
  },
    h('div', { style: row }, h('label', null, h('input', { type: 'checkbox', checked: keys.includes(r.key), disabled: busy,
      onChange: () => { pick(toggleItem(keys, r.key)); tell('') } }), '摘录 ' + (i + 1) + ' · ' + r.name),
      button('原页 ' + r.page + ' / ' + r.total, () => onPage(r.volumeId, r.page))),
    h('p', null, [r.pageType, r.category, r.speaker, '事件时间 ' + r.time].join(' · ')),
    h('p', { style: literal }, h('strong', null, '原话　'), r.text),
    h('p', { style: literal }, '摘要（理解层）　' + (r.summary || '未提供当前版本摘要')),
    h('small', null, '来源 ' + r.source + ' · ' + r.author + ' · 引文版本 ' + r.revision),
    pairs.filter(p => p.a === r.key || p.b === r.key).map(p => {
      const other = p.a === r.key ? p.b : p.a
      return h('div', { key: other },
        button('对照摘录 ' + position(other), () => { pick([r.key, other]); refs.current.get(other)?.focus() }),
        h('p', { style: literal }, '人工解释　' + (p.explanation || '暂无') + '\n待追问　' + (p.question || '暂无')))
    }))
}

function Panel({ caseId, api, files, onPage }) {
  const [volumeIds, volumes] = useState([]), [data, set] = useState(), [keys, select] = useState([])
  const [busy, lock] = useState(false), [notice, tell] = useState(''), [explanation, explain] = useState(''), [question, ask] = useState('')
  const alive = useRef(false), refs = useRef(new Map())
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const pairs = data?.pairs ?? []
  const pair = keys.length === 2 && pairs.find(p => keys.includes(p.a) && keys.includes(p.b))
  const position = k => data.rows.findIndex(r => r.key === k) + 1
  function pick(next, values = pairs) {
    const existing = next.length === 2 && values.find(p => next.includes(p.a) && next.includes(p.b))
    select(next); explain(existing?.explanation || ''); ask(existing?.question || '')
  }
  const request = (action, params) => api('/materials/excerpts', { action, caseId, volumeIds, ...params })
  const run = action => runExcerptAction({ action, request, keys, pairs, pair, explanation, question, alive, set, pick, tell, lock })
  const button = (text, fn, disabled = false) => h('button', { type: 'button', disabled: disabled || busy, onClick: fn }, text)
  const dirty = keys.length === 2 && (explanation !== (pair?.explanation || '') || question !== (pair?.question || ''))
  return h('details', null, h('summary', null, '言词摘录与对照'),
    h('p', null, '选卷后读取当前版本中含说话人和时间的引文。可对照两条原话，措辞不同不等于矛盾。'),
    h('div', { style: row }, files.map(f => h('label', { key: f.fid },
      h('input', { type: 'checkbox', disabled: busy, checked: volumeIds.includes(f.fid), onChange: () => { volumes(toggleItem(volumeIds, f.fid)); set(null); pick([]); tell('') } }), f.name))),
    button('读取或刷新摘录', () => run('list'), !volumeIds.length),
    h('span', { role: 'status' }, busy ? '正在核对原件…' : notice),
    data && h('div', null,
      h('p', null, '所选卷宗已提取 ' + data.complete + '/' + data.total + ' 页'),
      data.progress.map(r => h('p', { key: r.volumeId }, r.name + ' · ' + r.complete + '/' + r.count, r.pending.length ? ' · 待识别或复核 ' + r.pending.join('、') + ' 页' : '')),
      data.unavailable.map(r => h('p', { key: r.volumeId + ':' + r.page }, r.name + ' 第 ' + r.page + ' 页的原话需重新核对，未纳入。', button('核对原页', () => onPage(r.volumeId, r.page)))),
      !data.rows.length && h('p', null, '选中卷宗暂无有效言词引文。请先在原页录入原话、说话人和事件时间。'),
      data.rows.map((r, i) => h(ExcerptCard, { key: r.key, r, i, keys, busy, pairs, position, refs, pick, tell, onPage, button })),
      keys.length === 2 && h('fieldset', { disabled: busy },
        h('legend', null, '摘录 ' + keys.map(position).join(' ↔ ') + ' · 人工对照（待核）'),
        h('label', null, '解释', h('textarea', { value: explanation, onChange: e => explain(e.target.value) })),
        h('label', null, '待追问', h('textarea', { value: question, onChange: e => ask(e.target.value) })),
        button('保存对照', () => run('compare'), !dirty || !(explanation.trim() || question.trim()))),
      button('下载已选摘录 DOCX（' + keys.length + '）', () => run('export'), !keys.length || dirty),
      h('p', null, '按勾选顺序导出。仅在两条原话均已选中时附上已保存对照。')))
}
