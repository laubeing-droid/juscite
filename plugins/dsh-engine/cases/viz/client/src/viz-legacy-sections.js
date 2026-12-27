import React from 'react'
import { mountFactBoard } from '../upstream/fact-board-builder.js'
import { mountCourseware } from '../upstream/courseware-builder.js'
import { vizApi, downloadBase64 } from './viz-brief-confrontation.js'
import { RelationWorkbenchSection } from './viz-relation-chain.js'

const h = React.createElement, { useEffect, useRef, useState } = React
const TYPES = { timeline: '时间线与期间图', relation_graph: '关系图', flowchart: '流程图' }
const FORMATS = { svg: '矢量图 SVG', html: '离线 HTML', drawio: '可编辑 draw.io', vsdx: '可编辑 Visio', mmd: 'Mermaid 源码', pptx: '可编辑 PowerPoint', trace: '来源索引' }
const emptyItem = (id) => ({ id, kind: 'event', date: '', start: '', end: '', endConvention: 'exclusive', title: '', note: '', lane: 'a', src_sids: ['s1'], factualState: 'unreviewed' })
const nextId = (prefix, rows, key = 'id') => { let n = 1; while (rows.some((r) => r[key] === prefix + n)) n++; return prefix + n }

function TimelineEditorFields({ st, ui }) {
  const { field, area, button, select } = ui
  return h(React.Fragment, null,
    select('来源投影', st.projection, [['', '常规时间图'], ['working', '工作时间轴'], ['SoF', '事实陈述'], ['witness', '证人准备']], (v) => { st.setProjection(v); st.setPlan(null) }),
    st.projection && select('重要性视角', st.perspective, [['plaintiff', '原告'], ['defendant', '被告']], (v) => { st.setPerspective(v); st.setPlan(null) }),
    st.plan?.projection && h('aside', null, h('strong', null, `纳入 ${st.plan.projection.included} / ${st.plan.projection.total}，筛查排除 ${st.plan.projection.excludedScreening}`),
      h('p', null, '未读材料 ' + st.plan.projection.unread.join('、')),
      st.plan.projection.includedRows.map((v) => h('p', { key: v.id }, `${v.memberIds.join(' + ')} · ${v.importance || '未标'} · ${v.src_sids.join('、')}`)),
      st.plan.projection.excluded.map((v) => h('p', { key: v.id }, `${v.memberIds.join(' + ')} · ${v.date} · ${{ screening: '保密或待核', internal: '内部日志', unread: '未读', conflicting_dates: '日期冲突', unconfirmed: '未确认发生' }[v.reason]}`))),
    h('details', { open: true }, h('summary', null, '1 · 原文与位置'), st.sources.map((src, i) => h('fieldset', { key: src.sid }, h('legend', null, `来源 ${i + 1}`),
      field(`来源${i + 1}材料名`, src.document, (v) => st.changeSource(i, 'document', v), { maxLength: 240 }),
      field(`来源${i + 1}页码或位置`, src.locator, (v) => st.changeSource(i, 'locator', v), { maxLength: 160 }),
      st.projection && h(React.Fragment, null,
        ...[['sourceVersion', '材料版本'], ['pageSpan', '页段'], ['analysisSource', '分析依据']].map(([k, l]) => field(l, src[k] || '', (v) => st.changeSource(i, k, v))),
        select('来源类型', src.sourceFactType || 'document', [['document', '文书'], ['testimony', '证言'], ['statement', '陈述'], ['internal', '内部日志'], ['unread', '未读']], (v) => st.changeSource(i, 'sourceFactType', v)),
        select('筛查', src.screening || 'pending', [['pending', '待核'], ['confidential', '保密'], ['cleared', '通过']], (v) => st.changeSource(i, 'screening', v))),
      area(`来源${i + 1}原文`, src.quote, (v) => st.changeSource(i, 'quote', v), { maxLength: 8000 }),
      select(`来源${i + 1}介质`, src.medium, [['text', '文字材料'], ['image', '读图转写（须对照原图）']], (v) => st.changeSource(i, 'medium', v)))),
      button('添加来源材料', () => st.setSources((p) => [...p, { sid: nextId('s', p, 'sid'), document: '', locator: '', quote: '', medium: 'text' }]))),
    h('details', null, h('summary', null, '语义泳道'), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: st.dual, onChange: (e) => { st.setDual(e.target.checked); st.setPlan(null) } }), ' 使用两个已核实身份的泳道'), st.dual && h(React.Fragment, null,
      field('上方泳道身份', st.laneLabels[0], (v) => { st.setLaneLabels([v, st.laneLabels[1]]); st.setLaneConfirmed(false); st.setPlan(null) }, { maxLength: 20 }),
      field('下方泳道身份', st.laneLabels[1], (v) => { st.setLaneLabels([st.laneLabels[0], v]); st.setLaneConfirmed(false); st.setPlan(null) }, { maxLength: 20 }),
      h('p', null, '泳道表示已核实的材料主体；一方转述的内容仍属该方材料。'), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: st.laneConfirmed, onChange: (e) => { st.setLaneConfirmed(e.target.checked); st.setPlan(null) } }), ' 已核对两个身份'))),
    h('h2', null, '2 · 事项与期间'), st.items.map((row, i) => h('fieldset', { key: row.id }, h('legend', null, `事项 ${i + 1}`),
      select(`事项${i + 1}类型`, row.kind, [['event', '时点'], ['period', '期间']], (v) => st.changeItem(i, 'kind', v)),
      row.kind === 'period' ? h(React.Fragment, null, field(`事项${i + 1}开始日期`, row.start || '', (v) => st.changeItem(i, 'start', v), { type: 'date' }), field(`事项${i + 1}结束日期`, row.end || '', (v) => st.changeItem(i, 'end', v), { type: 'date' }), select(`事项${i + 1}末日口径`, row.endConvention, [['exclusive', '不含末日'], ['inclusive', '含末日']], (v) => st.changeItem(i, 'endConvention', v))) : field(`事项${i + 1}日期（不明可留空）`, row.date || '', (v) => st.changeItem(i, 'date', v), { type: 'date' }),
      st.dual && select(`事项${i + 1}归属`, row.lane || 'a', [['a', st.laneLabels[0] || '上方身份'], ['b', st.laneLabels[1] || '下方身份']], (v) => st.changeItem(i, 'lane', v)),
      field(`事项${i + 1}卡片文字`, row.title || '', (v) => st.changeItem(i, 'title', v), { maxLength: 60 }), area(`事项${i + 1}附注`, row.note || '', (v) => st.changeItem(i, 'note', v), { maxLength: 200 }),
      st.projection && h(React.Fragment, null, ...[['eventKey', '同一事件号'], ['analysisSource', '分析依据'], ['plaintiff', '原告重要性'], ['defendant', '被告重要性']].map(([k, l]) => field(l, row[k] || '', (v) => st.changeItem(i, k, v))),
        st.projection !== 'working' && h('label', null, h('input', { type: 'checkbox', checked: st.includeScreened.includes(row.id), onChange: (e) => { st.setInclude(e.target.checked ? [...st.includeScreened, row.id] : st.includeScreened.filter((id) => id !== row.id)); st.setPlan(null) } }), '经复核特准纳入本项保密或待核材料')),
      h('label', { className: 'jv-field' }, '原文来源（可多选）', h('select', { multiple: true, size: Math.min(4, st.sources.length), value: row.src_sids || [], 'aria-label': `事项${i + 1}原文来源`, onChange: (e) => st.changeItem(i, 'src_sids', [...e.target.selectedOptions].map((o) => o.value)) }, st.sources.map((s, n) => h('option', { key: s.sid, value: s.sid }, s.document || `来源 ${n + 1}`)))),
      h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: row.factualState === 'occurred', onChange: (e) => st.changeItem(i, 'factualState', e.target.checked ? 'occurred' : 'unreviewed') }), ' 已核对为发生的事实，日期与身份仍须人工确认'),
      st.plan?.capacities.find((v) => v.id === row.id) && h('p', { className: 'jv-capacity' }, '本轮容量：卡片文字最多26字，附注最多56字；只删减原文，不添写事实。'),
      st.items.length > 1 && button(`移除事项 ${i + 1}`, () => { st.setItems(st.items.filter((_, n) => n !== i)); st.setPlan(null) }))),
    button('添加事项', () => { st.setItems((p) => [...p, emptyItem(nextId('e', p))]); st.setPlan(null) }, { disabled: st.busy || st.items.length >= 100 }),
    button('先计算版面与容量', () => st.act(() => st.render(true))),
    st.plan && h('p', { className: 'jv-capacity' }, `已按数据选择${{ dated: '日期比例轴', numbered: '等距编号轴', periods: '日期比例期间图' }[st.plan.mode]}。共${st.plan.capacities.length}项；不会补造缺失日期。`))
}

function GraphAndFlowFields({ type, st, ui }) {
  const { field, area, button, select } = ui
  if (type === 'relation_graph') return h(React.Fragment, null,
    h('h2', null, '实体'), st.entities.map((row, i) => h('fieldset', { key: row.id }, h('legend', null, `实体 ${i + 1}`),
      field(`实体${i + 1}名称`, row.label, (v) => st.setEntities(st.entities.map((it, n) => (n === i ? { ...it, label: v } : it))), { maxLength: 40 }),
      select(`实体${i + 1}类型`, row.kind, [['person', '当事人'], ['org', '机构'], ['property', '财产'], ['event', '事件'], ['place', '场所'], ['other', '其他']], (v) => st.setEntities(st.entities.map((it, n) => (n === i ? { ...it, kind: v } : it)))))),
    button('添加实体', () => st.setEntities([...st.entities, { id: nextId('n', st.entities), label: '', kind: 'other' }])),
    h('h2', null, '关系'), st.relations.map((row, i) => h('fieldset', { key: i },
      select(`关系${i + 1}起点`, row.source, st.entities.map((it) => [it.id, it.label || it.id]), (v) => st.setRelations(st.relations.map((it, n) => (n === i ? { ...it, source: v } : it)))),
      select(`关系${i + 1}终点`, row.target, st.entities.map((it) => [it.id, it.label || it.id]), (v) => st.setRelations(st.relations.map((it, n) => (n === i ? { ...it, target: v } : it)))),
      field(`关系${i + 1}说明`, row.label, (v) => st.setRelations(st.relations.map((it, n) => (n === i ? { ...it, label: v } : it))), { maxLength: 40 }),
      button(`移除关系 ${i + 1}`, () => st.setRelations(st.relations.filter((_, n) => n !== i))))),
    button('添加关系', () => st.setRelations([...st.relations, { source: st.entities[0].id, target: st.entities[1]?.id || '', label: '' }]), { disabled: st.busy || st.entities.length < 2 }))
  return h(React.Fragment, null,
    h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: st.explicitEdges, 'aria-label': '明确连接流程步骤', onChange: (e) => { st.setExplicitEdges(e.target.checked); if (e.target.checked && !st.edges.length) st.setEdges(st.steps.slice(1).map((r, i) => ({ source: st.steps[i].id, target: r.id, label: '' }))) } }), ' 明确连接步骤：分叉、汇合与返回'),
    h('p', { className: 'jv-muted' }, st.explicitEdges ? '只绘制下方登记的连接，支持回到前一步或本步重试；不自动增加数组主链。命名侧支仍是终点。' : '按步骤顺序绘制主链，分支是命名终点。需要回接或并行汇合时开启明确连接。'),
    h('h2', null, '流程步骤'), st.steps.map((row, i) => h('fieldset', { key: row.id }, h('legend', null, `步骤 ${i + 1}`),
      select(`步骤${i + 1}类型`, row.kind, [['start', '起点'], ['process', '过程'], ['decision', '判断'], ['end', '终点']], (v) => st.changeStep(i, 'kind', v)),
      field(`步骤${i + 1}标题`, row.title, (v) => st.changeStep(i, 'title', v), { maxLength: 60 }), area(`步骤${i + 1}附注`, row.note, (v) => st.changeStep(i, 'note', v), { maxLength: 200 }),
      row.branches.map((b, n) => h('div', { key: n, className: 'jv-branch' }, field(`步骤${i + 1}分支${n + 1}条件`, b.label, (v) => st.changeStep(i, 'branches', row.branches.map((it, k) => (k === n ? { ...it, label: v } : it))), { maxLength: 20 }), field(`步骤${i + 1}分支${n + 1}事项`, b.title, (v) => st.changeStep(i, 'branches', row.branches.map((it, k) => (k === n ? { ...it, title: v } : it))), { maxLength: 60 }), button(`移除分支 ${n + 1}`, () => st.changeStep(i, 'branches', row.branches.filter((_, k) => k !== n))))),
      button('添加本步分支', () => st.changeStep(i, 'branches', [...row.branches, { label: '', title: '', note: '' }]), { disabled: st.busy || row.branches.length >= 4 }),
      st.steps.length > 1 && button(`移除步骤 ${i + 1}`, () => { if (st.edges.some((e) => e.source === row.id || e.target === row.id) && !confirm('移除此步骤及其已登记连接？')) return; st.setSteps(st.steps.filter((_, n) => n !== i)); st.setEdges(st.edges.filter((e) => e.source !== row.id && e.target !== row.id)) }))),
    button('添加步骤', () => st.setSteps([...st.steps, { id: nextId('step', st.steps), title: '', note: '', kind: 'process', branches: [] }]), { disabled: st.busy || st.steps.length >= 60 }),
    st.explicitEdges && h('section', { 'aria-label': '流程连接' }, h('h2', null, '明确连接'), st.edges.map((row, i) => h('fieldset', { key: i }, h('legend', null, `连接 ${i + 1}`),
      select(`连接${i + 1}起点`, row.source, st.steps.map((s) => [s.id, s.title || s.id]), (v) => st.setEdges(st.edges.map((e, n) => (n === i ? { ...e, source: v } : e)))),
      select(`连接${i + 1}终点`, row.target, st.steps.map((s) => [s.id, s.title || s.id]), (v) => st.setEdges(st.edges.map((e, n) => (n === i ? { ...e, target: v } : e)))),
      field(`连接${i + 1}说明`, row.label, (v) => st.setEdges(st.edges.map((e, n) => (n === i ? { ...e, label: v } : e))), { maxLength: 40 }),
      button(`移除连接 ${i + 1}`, () => st.setEdges(st.edges.filter((_, n) => n !== i))))),
      button('添加流程连接', () => st.setEdges([...st.edges, { source: st.steps[0].id, target: st.steps[1]?.id || st.steps[0].id, label: '' }]), { disabled: st.busy || st.edges.length >= 200 })))
}

export function LegacyVizPage({ threadId }) {
  const [solver, showSolver] = useState(false), [type, setType] = useState('timeline'), [title, setTitle] = useState(''), [items, setItems] = useState([emptyItem('e1')])
  const [projection, setProjection] = useState(''), [perspective, setPerspective] = useState('plaintiff'), [includeScreened, setInclude] = useState([])
  const [sources, setSources] = useState([{ sid: 's1', document: '', locator: '', quote: '', medium: 'text' }]), [dual, setDual] = useState(false)
  const [laneLabels, setLaneLabels] = useState(['', '']), [laneConfirmed, setLaneConfirmed] = useState(false), [plan, setPlan] = useState(null)
  const [entities, setEntities] = useState([{ id: 'n1', label: '', kind: 'person' }]), [relations, setRelations] = useState([])
  const [steps, setSteps] = useState([{ id: 'step1', title: '', note: '', kind: 'start', branches: [] }]), [explicitEdges, setExplicitEdges] = useState(false), [edges, setEdges] = useState([])
  const [result, setResult] = useState(null), [preview, setPreview] = useState(''), [saved, setSaved] = useState([]), [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [zoom, setZoom] = useState(1)
  const sequence = useRef(0), currentRequest = useRef(''), cancelled = useRef(false), live = useRef(true)
  useEffect(() => { live.current = true; vizApi('artifacts').then((v) => { if (live.current) setSaved(v.items) }).catch((e) => { if (live.current) setError(e.message) }); return () => { live.current = false } }, [])
  const refresh = async () => { const v = await vizApi('artifacts'); if (live.current) setSaved(v.items) }
  const act = async (work) => { cancelled.current = false; setBusy(true); setError(''); setNotice(''); try { await work() } catch (e) { if (live.current && !cancelled.current) setError(e.message) } finally { if (live.current) setBusy(false) } }
  const ui = {
    field: (l, v, on, ex = {}) => h('label', { className: 'jv-field' }, l, h('input', { value: v, 'aria-label': l, onChange: (e) => on(e.target.value), ...ex })),
    area: (l, v, on, ex = {}) => h('label', { className: 'jv-field' }, l, h('textarea', { value: v, rows: 3, 'aria-label': l, onChange: (e) => on(e.target.value), ...ex })),
    button: (l, on, ex = {}) => h('button', { type: 'button', disabled: busy, onClick: on, ...ex }, l),
    select: (l, v, opts, on) => h('label', { className: 'jv-field' }, l, h('select', { value: v, 'aria-label': l, onChange: (e) => on(e.target.value) }, opts.map(([id, lab]) => h('option', { key: id, value: id }, lab)))),
  }
  const changeItem = (i, k, v) => { setItems((p) => p.map((r, n) => (n === i ? { ...r, [k]: v } : r))); if (projection || !['title', 'note', 'src_sids', 'factualState'].includes(k)) setPlan(null) }
  const changeSource = (i, k, v) => { setSources((p) => p.map((r, n) => (n === i ? { ...r, [k]: v } : r))); if (projection) setPlan(null) }
  const changeStep = (i, k, v) => setSteps((p) => p.map((r, n) => (n === i ? { ...r, [k]: v } : r)))
  function argumentsFor(planning = false) {
    if (type === 'relation_graph') return { title, entities, relations, formats: Object.keys(FORMATS).filter((k) => k !== 'trace') }
    if (type === 'flowchart') return { title, steps, ...(explicitEdges ? { edges } : {}), formats: Object.keys(FORMATS).filter((k) => k !== 'trace') }
    const validSources = planning ? sources.filter((r) => r.document.trim() && r.locator.trim() && r.quote.trim()) : sources, ids = new Set(validSources.map((r) => r.sid))
    const rows = items.map(({ kind, ...r }) => ({ ...r, lane: dual ? r.lane : 'a', ...(planning ? { src_sids: r.src_sids.filter((id) => ids.has(id)) } : {}) }))
    return { title, protocol: 'capacity-v1', ...(projection ? { projection, perspective, includeScreened: includeScreened.filter((id) => items.some((r) => r.id === id)) } : {}), action: planning ? 'plan' : 'render', sources: validSources, lanes: dual ? [{ id: 'a', label: laneLabels[0], confirmed: laneConfirmed }, { id: 'b', label: laneLabels[1], confirmed: laneConfirmed }] : [{ id: 'a', label: '材料事项', confirmed: true }], events: rows.filter((_, i) => items[i].kind === 'event'), spans: rows.filter((_, i) => items[i].kind === 'period'), formats: Object.keys(FORMATS) }
  }
  const show = async (v) => { setResult(v); setPreview(''); setZoom(1); const f = v.files.find((x) => x.format === 'svg'); if (f) { const c = await vizApi('artifact?encoding=base64&file=' + encodeURIComponent(f.path.split(/[\\/]/).at(-1))); if (live.current) setPreview('data:image/svg+xml;base64,' + c.contentBase64) } }
  const render = async (planning) => { cancelled.current = false; const requestId = 'viz-ui-' + ++sequence.current; currentRequest.current = requestId; let v; try { v = await vizApi('render', { type, args: argumentsFor(planning), requestId }) } finally { currentRequest.current = '' } if (planning) { setPlan(v.plan); setNotice('版面已计算。按每项容量摘录原文，再生成图件。') } else { await show(v); await refresh(); setNotice('图件和输入已保存在本机。请对照原材料复核后使用。') } }
  const download = async (f) => { const c = await vizApi('artifact?encoding=base64&file=' + encodeURIComponent(f.path.split(/[\\/]/).at(-1))); downloadBase64(c.contentBase64, c.filename, c.mime) }
  const reopen = async () => {
    const v = await vizApi('artifact?file=' + encodeURIComponent(selected)), inp = v.input
    setType(v.type); setTitle(inp.title || ''); setPlan(null)
    if (v.type === 'timeline') { setProjection(inp.projection || ''); setPerspective(inp.perspective || 'plaintiff'); setInclude(inp.includeScreened || []); setSources(inp.sources?.length ? inp.sources : [{ sid: 's1', document: '', locator: '', quote: '', medium: 'text' }]); setItems([...(inp.spans || []).map((r, n) => ({ ...emptyItem(r.id || 'p' + (n + 1)), ...r, kind: 'period' })), ...(inp.events || []).map((r, n) => ({ ...emptyItem(r.id || 'e' + (n + 1)), ...r, kind: 'event' }))]); setDual(inp.lanes?.length === 2); setLaneLabels(inp.lanes?.map((r) => r.label) || ['', '']); setLaneConfirmed(inp.lanes?.every((r) => r.confirmed) || false) }
    else if (v.type === 'relation_graph') { setEntities(inp.entities.map((r) => ({ kind: 'other', ...r }))); setRelations(inp.relations || []) }
    else { setSteps(inp.steps.map((r) => ({ note: '', kind: 'process', branches: [], ...r }))); setExplicitEdges(Array.isArray(inp.edges)); setEdges(inp.edges || []) }
    await show(v.result); setNotice('已打开本机保存的图件与输入。修改时间或结构后请重新计算版面。')
  }
  const st = { projection, setProjection, perspective, setPerspective, includeScreened, setInclude, sources, setSources, dual, setDual, laneLabels, setLaneLabels, laneConfirmed, setLaneConfirmed, plan, setPlan, items, setItems, entities, setEntities, relations, setRelations, steps, setSteps, explicitEdges, setExplicitEdges, edges, setEdges, busy, changeItem, changeSource, changeStep, act, render }
  return h('main', { className: 'jv-page' }, h('header', { className: 'jv-header' }, h('div', null, h('h1', null, '案件可视化'), h('p', null, '本机排图、原文溯源、可编辑交付。')), h('span', null, '本机保存')),
    h('nav', { className: 'jv-tabs', 'aria-label': '图件类型' }, Object.entries(TYPES).map(([k, l]) => ui.button(l, () => { setType(k); setPlan(null); setError('') }, { key: k, 'aria-pressed': type === k }))),
    ui.button('关系求解工作台', () => { showSolver(true); setType('relation_graph'); setPlan(null) }),
    solver && h(RelationWorkbenchSection, { threadId, title, entities, relations, close: () => { setType('relation_graph'); showSolver(false) } }),
    error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
    saved.length > 0 && h('section', { className: 'jv-saved' }, ui.select('已保存图件', selected, [['', '选择本机图件'], ...saved.map((r) => [r.file, r.title])], setSelected), ui.button('打开图件与输入', () => act(reopen), { disabled: busy || !selected })),
    h('div', { className: 'jv-columns' }, h('section', { className: 'jv-editor' }, ui.field('图题', title, setTitle, { maxLength: 80 }),
      type === 'timeline' ? h(TimelineEditorFields, { st, ui }) : h(GraphAndFlowFields, { type, st, ui }),
      h('div', { className: 'jv-actions' }, ui.button(busy ? '正在本机生成…' : '生成本机图件', () => act(() => render(false)), { className: 'jv-primary', disabled: busy || (type === 'timeline' && !plan) }), busy && currentRequest.current && ui.button('取消生成', async () => { try { const v = await vizApi('cancel', { requestId: currentRequest.current }); if (v.cancelled) { cancelled.current = true; setNotice('已取消，自有导出进程已结束。') } } catch (e) { setError(e.message) } }, { disabled: false })),
      h('p', { className: 'jv-muted' }, '所有输入、来源与图件留在本机。图形不认证事实，不代替法律判断。')),
      h('section', { className: 'jv-preview' }, h('h2', null, '预览与交付'), preview ? h(React.Fragment, null,
        h('p', { className: 'jv-muted' }, `当前图件：${result.title}。输入变动后请重新生成；下载对应这里显示的版本。`),
        h('div', { className: 'jv-actions' }, ui.button('缩小预览', () => setZoom(Math.max(.25, zoom / 1.25))), ui.button('放大预览', () => setZoom(Math.min(4, zoom * 1.25))), ui.button('适合宽度', () => setZoom(1))),
        h('div', { className: 'jv-canvas' }, h('img', { src: preview, alt: result.title + ' 本机图件预览', style: { width: zoom * 100 + '%', maxWidth: 'none' } })),
        result.warnings?.map((w) => h('p', { key: w, role: 'note', className: 'jv-muted' }, w)), h('div', { className: 'jv-downloads' }, result.files.map((f) => ui.button('下载 ' + FORMATS[f.format], () => act(() => download(f)), { key: f.format }))))
        : h('p', { className: 'jv-empty' }, '输入结构与来源后生成图件。时间线先算版面，再按容量摘录；这里会显示实际本机产物。'))))
}

export function FactBoardSection({ threadId, caseId }) {
  const [runs, setRuns] = useState([]), [selected, setSelected] = useState(''), [busy, lock] = useState(false), [error, warn] = useState(''), [notice, setNotice] = useState('')
  const host = useRef(null), board = useRef(null), meta = useRef(null)
  useEffect(() => { let stop = false; if (threadId) vizApi('factboard/runs?threadId=' + encodeURIComponent(threadId)).then((v) => { if (!stop) setRuns(v.runs || []) }).catch((e) => { if (!stop) warn(e.message) }); return () => { stop = true; board.current?.destroy?.(); board.current = null } }, [threadId])
  const utf8 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  const chronicleRows = (html) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())).filter((c) => c.length === 5).map(([, date, item, content, note]) => ({ date, item, content, note_parts: note.split(/[；;]/).filter(Boolean) }))
  async function save(filename, text, mime) {
    const m = meta.current; if (!m) return
    try {
      if (filename.endsWith('.base.json')) {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-viz/factboard/save', 'POST', JSON.stringify({ threadId, runId: m.runId, name: filename, text, mime, baseMtime: m.baseMtime })), val = JSON.parse(res.body)
        if (!res.ok || val.ok === false) { setNotice(res.status === 409 ? '底稿已被重新生成，请重新加载后再导出' : (val.message || '底稿写回未完成')); return }
        meta.current = { ...m, baseMtime: val.baseMtime }; setNotice('裁决已写回底稿'); return
      }
      if (filename.endsWith('大事记表.doc')) {
        const rows = chronicleRows(text); if (!rows.length || !caseId) { setNotice('大事记表导出失败'); return }
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/chronicle-export', 'POST', JSON.stringify({ caseId, rows })), doc = JSON.parse(res.body)
        if (!res.ok || doc.ok === false) throw new Error(doc.message || '大事记表出稿未完成')
        const name = m.title + '-大事记表.docx'
        await vizApi('factboard/save', { threadId, runId: m.runId, name, text: doc.contentBase64, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', encoding: 'base64' })
        downloadBase64(doc.contentBase64, name); return
      }
      const name = filename.endsWith('事实经过.doc') ? filename.slice(0, -4) + '.html' : filename
      await vizApi('factboard/save', { threadId, runId: m.runId, name, text, mime: filename.endsWith('事实经过.doc') ? 'text/html' : mime })
      const data = await vizApi('viz-run/artifact?encoding=base64&' + new URLSearchParams({ threadId, runId: m.runId }) + '&name=' + encodeURIComponent(name))
      downloadBase64(data.contentBase64, name)
    } catch (e) { setNotice(e.message || '保存未完成') }
  }
  async function open() {
    const row = runs.find((v) => v.runId === selected); if (!row || !host.current) return
    lock(true); warn(''); setNotice('')
    try {
      const q = new URLSearchParams({ threadId, runId: row.runId })
      const html = await vizApi('viz-run/artifact?encoding=base64&' + q + '&name=' + encodeURIComponent(row.html))
      if (row.base) await vizApi('viz-run/artifact?encoding=base64&' + q + '&name=' + encodeURIComponent(row.base))
      meta.current = { runId: row.runId, title: row.title, baseMtime: row.baseMtime }; board.current?.destroy?.()
      board.current = mountFactBoard(host.current, { save }); board.current.load(utf8(html.contentBase64))
    } catch (e) { warn(e.message) } finally { lock(false) }
  }
  return h('section', { className: 'jv-page' }, h('h2', null, '案件看板'), h('p', { className: 'jv-muted' }, '还没有看板？在对话里让助手用「案件看板」整理材料。'), !threadId && h('p', null, '请先选择已绑定工作区的对话。'),
    threadId && h('div', { className: 'jv-saved' }, h('label', { className: 'jv-field' }, '运行', h('select', { value: selected, onChange: (e) => setSelected(e.target.value), 'aria-label': '案件看板运行' }, h('option', { value: '' }, '选择一次运行'), runs.map((v) => h('option', { key: v.runId, value: v.runId }, `${v.title} · ${new Date(v.generated).toLocaleString()}`)))), h('button', { type: 'button', disabled: busy || !selected, onClick: open }, busy ? '正在打开…' : '打开看板')),
    error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
    h('div', { ref: host, style: { height: '72vh', border: '1px solid var(--ds-border)', borderRadius: '8px' } }))
}

export function CoursewareSection() {
  const [jobId, setJobId] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const host = useRef(null), ctrl = useRef(null)
  const ask = async (action, body) => {
    const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-viz/courseware/' + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let val = null; try { val = JSON.parse(res.body) } catch {}
    if (!res.ok) throw new Error((val && (val.message || val.error)) || '课件操作未完成')
    return val || {}
  }
  const start = async () => { setBusy(true); setError(''); setNotice(''); try { const v = await ask('start', { title: '未命名课件' }); setJobId(v.jobId); setNotice('已建课件作业：' + v.jobId) } catch (e) { setError(e.message || '建立课件作业未完成') } finally { setBusy(false) } }
  useEffect(() => {
    if (!jobId || !host.current) return
    const api = {
      open: () => ask('command', { jobId, command: 'open' }),
      save: async ({ base, deck }) => { const v = await ask('command', { jobId, command: 'save', base, deck }); if (v?.conflict) return v; if (v?.ok === false) throw new Error(v.error || v.message || '保存失败'); return v },
      compose: (q) => ask('command', { jobId, command: 'compose', ...q }),
      export: (q) => ask('command', { jobId, command: 'export', ...q }),
      download: (name) => ask('artifact?' + new URLSearchParams({ jobId, name })),
      cancel: () => ask('status', { jobId, cancel: true }),
    }
    try { ctrl.current = mountCourseware(host.current, api) } catch (e) { setError(e.message || '课件画布装载失败') }
    return () => { ctrl.current?.destroy?.(); ctrl.current = null }
  }, [jobId])
  return h('section', { className: 'jv-page', 'data-courseware-section': 'true' },
    h('h2', null, '课件画布'), h('p', { className: 'jv-muted' }, '原 V7 课件画布：拖卡/吸附/撤销/换页/自动保存；同页冲突三栏由您选择、异页自动合并；导出经本机白名单命令（PPTX/DOCX/CSV），DOCX 走现真正 DOCX 通道，CSV 仍标 CSV。'),
    !jobId && h('div', { className: 'jv-actions' }, h('button', { type: 'button', className: 'jv-primary', disabled: busy, onClick: start }, busy ? '正在建立…' : '新建课件作业')),
    error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
    h('div', { ref: host, style: { minHeight: '660px', border: '1px solid var(--ds-border)', borderRadius: '8px', overflow: 'hidden' } }))
}

const SCRIPT_EXAMPLES = [
  ['viz-legal-chart-master', '图表', 'make.py', ['@example:bar-filings.json', '-o', '图表']],
  ['viz-fact-chronology-master', '事实时间线', 'build_page.py', ['@example:lending.base.json', '-o', '事实.html']],
  ['viz-trial-confrontation-master', '庭审矩阵', 'build_matrix.py', ['@example:matrix-input.json', '矩阵.xlsx']],
  ['viz-litigation-redraw', '时间轴环境检查', 'doctor.py', ['--for', 'timeline']],
  ['viz-chronicle-master', '大事记', 'build_xlsx.py', ['@material:渲染输入.json', '母表.xlsx']],
  ['viz-legal-relation-master', '关系图', 'make.py', ['--help']],
  ['viz-litigation-redraw', '诉讼图件', 'render.py', ['--help']],
  ['viz-timeline-master', '时间线', 'pipeline.py', ['--help']],
  ['viz-legal-courseware-master', '课件（当前未随包）', 'make.py', []],
]

export function AdvancedScripts({ threadId }) {
  const [index, choose] = useState(0), [script, scriptName] = useState('make.py'), [args, edit] = useState(JSON.stringify(SCRIPT_EXAMPLES[0][3], null, 2))
  const [seconds, limit] = useState(300), [job, show] = useState(null), [busy, lock] = useState(false), [error, warn] = useState(''), [agreed, agree] = useState(false)
  const key = 'juscite-viz-last:' + threadId, query = (runId) => new URLSearchParams({ threadId, runId }).toString(), active = job?.status === 'running'
  const run = async (fn) => { lock(true); warn(''); try { await fn() } catch (e) { warn(e.message) } finally { lock(false) } }
  useEffect(() => { const runId = threadId && localStorage.getItem(key); if (runId) show({ runId, status: 'running' }) }, [])
  useEffect(() => {
    if (!active) return
    let stop = false, timer
    const poll = async () => { try { const next = await vizApi('viz-run/status?' + query(job.runId)); if (!stop) { show(next); if (next.status === 'running') timer = setTimeout(poll, 650) } } catch (e) { if (!stop) { warn(e.message); show({ ...job, status: 'unknown' }) } } }
    void poll(); return () => { stop = true; clearTimeout(timer) }
  }, [job?.runId, job?.status])
  const start = async () => { const r = await vizApi('viz-run/start', { skill: SCRIPT_EXAMPLES[index][0], script: 'scripts/' + script, args: JSON.parse(args), threadId, confirmed: agreed, timeoutSeconds: Number(seconds) }); localStorage.setItem(key, r.runId); show({ runId: r.runId, status: 'running' }); agree(false) }
  const download = async (name) => { const d = await vizApi('viz-run/artifact?encoding=base64&' + query(job.runId) + '&name=' + encodeURIComponent(name)); downloadBase64(d.contentBase64, name.split('/').at(-1)) }
  return h('details', { className: 'jv-page' }, h('summary', null, '高级脚本 · 本机可视化'),
    !threadId && h('p', null, '请先选择已绑定工作区的对话。'),
    h('fieldset', { disabled: busy || active || !threadId, onChange: () => agree(false) },
      h('label', null, '技能 ', h('select', { value: index, onChange: (e) => { const n = Number(e.target.value); choose(n); scriptName(SCRIPT_EXAMPLES[n][2]); edit(JSON.stringify(SCRIPT_EXAMPLES[n][3], null, 2)) } }, SCRIPT_EXAMPLES.map(([id, label], i) => h('option', { key: id, value: i, disabled: id === 'viz-legal-courseware-master' }, label)))),
      h('label', null, ' 脚本 scripts/', h('input', { value: script, readOnly: index === 3, onChange: (e) => scriptName(e.target.value) })),
      index === 3 ? h('p', null, '只检测本机能力，不联网、不安装。可下载检查报告，含本机路径，请勿直接外发。') : h('p', null, '参数按 JSON 数组传递。@material: 后填本工作区内明确选定的相对路径，@example: 后填随包示例名。写出文件请用相对名。'),
      h('textarea', { value: args, readOnly: index === 3, rows: 5, style: { width: '100%' }, 'aria-label': '脚本参数', onChange: (e) => edit(e.target.value) }),
      h('label', null, '超时（秒）', h('input', { type: 'number', min: 5, max: 1800, value: seconds, onChange: (e) => limit(e.target.value) }))),
    h('p', null, '输出目录为当前工作区的 viz-runs/任务编号。此操作没有操作系统级沙箱，程序可能访问其他目录。'),
    h('label', null, h('input', { type: 'checkbox', checked: agreed, disabled: busy || active, onChange: (e) => agree(e.target.checked) }), '我已核对脚本和材料，允许本次执行'),
    h('button', { disabled: !threadId || !agreed || busy || active, onClick: () => run(start) }, '运行选定脚本'),
    job && h('section', null, h('p', { role: 'status' }, job.runId, ' · ', job.status, ' · 退出码 ', job.exitCode ?? '未知', ' ', job.error),
      (active || job.status === 'unknown') && h('button', { disabled: busy, onClick: () => run(async () => show(await vizApi('viz-run/cancel', { threadId, runId: job.runId }))) }, '取消任务'),
      job.status === 'unknown' && h('button', { onClick: () => show({ ...job, status: 'running' }) }, '重新查询'),
      job.script === 'scripts/doctor.py' && job.status === 'done'
        ? h('section', { 'aria-label': '时间轴诊断报告' }, h('h3', null, '时间轴诊断报告'), h('ul', { style: { overflowWrap: 'anywhere' } }, job.stdoutTail.trim().split(/\r?\n/).map((line, i) => h('li', { key: i }, line))), job.stderrTail && h('pre', null, job.stderrTail))
        : h('pre', { style: { maxHeight: 230, overflow: 'auto' } }, job.stdoutTail, job.stderrTail),
      job.truncated && '仅显示尾部日志。', job.scanLimited && '扫描受限，可能尚有其他文件。',
      job.files?.length > 0 && h('p', null, job.status === 'done' ? '下载前请核对。' : '任务未成功，以下文件可能不完整。'),
      job.files?.map((name) => h('button', { key: name, onClick: () => run(() => download(name)) }, '下载 ' + name))),
    error && h('p', { role: 'alert' }, error))
}
